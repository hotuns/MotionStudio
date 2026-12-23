use serde_json::{json, Value};
use std::mem::{size_of, zeroed};
use windows_sys::Win32::{
    Foundation::*,
    System::{Diagnostics::ToolHelp::*, ProcessStatus::*, Threading::*},
};

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

fn processes() -> Vec<(u32, u32, u32, bool)> {
    let mut rows = vec![];
    unsafe {
        let raw = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if raw == INVALID_HANDLE_VALUE {
            return rows;
        }
        let snap = Handle(raw);
        let mut e: PROCESSENTRY32W = zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap.0, &mut e);
        while ok != 0 {
            let end = e
                .szExeFile
                .iter()
                .position(|&v| v == 0)
                .unwrap_or(e.szExeFile.len());
            let web = String::from_utf16_lossy(&e.szExeFile[..end])
                .eq_ignore_ascii_case("msedgewebview2.exe");
            rows.push((e.th32ProcessID, e.th32ParentProcessID, e.cntThreads, web));
            ok = Process32NextW(snap.0, &mut e);
        }
    }
    rows
}

fn ticks(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

#[derive(Default, serde::Serialize)]
struct Resources {
    processes: u32,
    threads: u32,
    handles: u64,
    working_set_bytes: u64,
    private_bytes: u64,
    cpu_ms: u64,
}
impl Resources {
    fn add(&mut self, pid: u32, threads: u32) {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
            if h.is_null() {
                return;
            }
            let h = Handle(h);
            let mut mem: PROCESS_MEMORY_COUNTERS_EX = zeroed();
            let mut count = 0;
            let mut times: [FILETIME; 4] = zeroed();
            let p = times.as_mut_ptr();
            if K32GetProcessMemoryInfo(
                h.0,
                (&raw mut mem).cast(),
                size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ) == 0
                || GetProcessHandleCount(h.0, &mut count) == 0
                || GetProcessTimes(h.0, p, p.add(1), p.add(2), p.add(3)) == 0
            {
                return;
            }
            self.processes += 1;
            self.threads += threads;
            self.handles += u64::from(count);
            self.private_bytes += mem.PrivateUsage as u64;
            self.working_set_bytes += mem.WorkingSetSize as u64;
            self.cpu_ms += (ticks(times[2]) + ticks(times[3])) / 10000;
        }
    }
}
pub(super) fn sample(engine: Option<u32>) -> Value {
    let rows = processes();
    let root = std::process::id();
    let mut ui = Resources::default();
    let mut worker = Resources::default();
    let mut web = Resources::default();
    let mut owners = vec![root];
    loop {
        let len = owners.len();
        for &(pid, parent, _, is_web) in &rows {
            if is_web && owners.contains(&parent) && !owners.contains(&pid) {
                owners.push(pid);
            }
        }
        if len == owners.len() {
            break;
        }
    }
    for (pid, _, threads, _) in rows {
        if pid == root {
            ui.add(pid, threads);
        } else if Some(pid) == engine {
            worker.add(pid, threads);
        } else if owners.contains(&pid) {
            web.add(pid, threads);
        }
    }
    let system = unsafe {
        let mut perf: PERFORMANCE_INFORMATION = zeroed();
        (K32GetPerformanceInfo(&mut perf,size_of::<PERFORMANCE_INFORMATION>() as u32)!=0)
            .then(||json!({"available_bytes":perf.PhysicalAvailable*perf.PageSize,
                "nonpaged_bytes":perf.KernelNonpaged*perf.PageSize,"commit_bytes":perf.CommitTotal*perf.PageSize}))
    };
    json!({"studio":ui,"engine":worker,"webview":web,"system":system})
}
