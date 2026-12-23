//! Only a port returned by this engine's attach is eligible for removal.
use super::*;
use flexinput_usbip::{vhci, HOST};
use std::ops::{Deref, DerefMut};

struct Location {
    port: i32,
    service: u16,
    bus: String,
    parent: Option<String>,
}
static PENDING: Mutex<Option<Location>> = Mutex::new(None);

#[cfg(test)]
#[test]
fn only_original_attachment_matches() {
    let loc = Location {
        port: 3,
        service: 18128,
        bus: "1-1".into(),
        parent: None,
    };
    let row = |port, host: &str, service: &str, bus: &str| vhci::Imported {
        port,
        host: host.into(),
        service: service.into(),
        busid: bus.into(),
    };
    assert!(loc.matches(&row(3, HOST, "18128", "1-1")));
    assert!(!loc.matches(&row(4, HOST, "18128", "1-1")));
    assert!(!loc.matches(&row(3, "other", "18128", "1-1")));
    assert!(!loc.matches(&row(3, HOST, "18129", "1-1")));
    assert!(!loc.matches(&row(3, HOST, "18128", "1-2")));
}

impl Location {
    fn matches(&self, row: &vhci::Imported) -> bool {
        row.port == self.port
            && row.host == HOST
            && row.busid == self.bus
            && row.service == self.service.to_string()
    }
    fn present(&self) -> Result<bool> {
        let rows = vhci::imported().map_err(|e| anyhow::anyhow!("{e:?}"))?;
        Ok(rows.iter().any(|row| self.matches(row)))
    }
    fn unplug(&self) -> Result<()> {
        let rows = vhci::imported().map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let owned = rows.iter().any(|row| self.matches(row));
        eprintln!(
            "[ds-life] unplug port={} imports={} matched={owned}",
            self.port,
            rows.len()
        );
        if owned {
            vhci::detach(self.port).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        }
        Ok(())
    }
    fn cancel(&self) {
        vhci::stop_attach_attempts(HOST, self.service, &self.bus);
    }
}

fn visible() -> bool {
    crate::visibility::composite_present(&flexinput_usbip::serial_for(KEY))
}

pub fn recover() -> Result<()> {
    super::probe()?;
    ready()?;
    ensure!(
        !crate::dualsense_relay::audio_busy(),
        "DualSense audio is still closing. Retry later."
    );
    Ok(())
}

pub(super) fn ready() -> Result<()> {
    let mut old = PENDING.lock().unwrap();
    let Some(loc) = old.as_ref() else {
        ensure!(!visible(), "Existing Motion Studio DualSense is still present. Close the other session before retrying.");
        return Ok(());
    };
    loc.cancel();
    // A failed startup may not have produced any HID nodes yet. The full
    // attachment tuple still belongs to our process-wide live loopback server.
    loc.unplug()?;
    wait_removed(loc)?;
    eprintln!("[ds-life] recovered port={}", loc.port);
    *old = None;
    Ok(())
}

fn wait_removed(loc: &Location) -> Result<()> {
    let start = Instant::now();
    loop {
        // The composite USB parent can outlive the HID collection while
        // Windows tears down its other functions, including audio.
        if !loc.present()?
            && loc
                .parent
                .as_deref()
                .and_then(flexinput_devices::devnode::locate)
                .is_none()
            && !visible()
        {
            return Ok(());
        }
        ensure!(
            start.elapsed() < Duration::from_millis(1200),
            "Virtual DualSense is still disconnecting. Retry from System settings."
        );
        std::thread::sleep(Duration::from_millis(60));
    }
}

pub(super) struct Attached {
    inner: Option<CompositeDevice>,
    loc: Location,
}
impl Attached {
    pub(super) fn new(mut device: CompositeDevice) -> Result<Self> {
        let (port, service, bus) = device
            .take_attachment()
            .ok_or_else(|| anyhow::anyhow!("Missing DualSense attachment"))?;
        eprintln!("[ds-life] attached port={port} service={service} bus={bus}");
        Ok(Self {
            inner: Some(device),
            loc: Location {
                port,
                service,
                bus,
                parent: None,
            },
        })
    }
    pub(super) fn remember_parent(&mut self, ids: &[String]) {
        let serial = flexinput_usbip::serial_for(KEY);
        self.loc.parent = ids
            .iter()
            .flat_map(|id| flexinput_devices::devnode::ancestors(id, 16))
            .find(|id| {
                id.rsplit('\\')
                    .next()
                    .is_some_and(|s| s.eq_ignore_ascii_case(&serial))
            });
        eprintln!(
            "[ds-life] enumerated port={} parent={} interfaces={}",
            self.loc.port,
            self.loc.parent.is_some(),
            ids.len()
        );
    }
}
impl Deref for Attached {
    type Target = CompositeDevice;
    fn deref(&self) -> &Self::Target {
        self.inner.as_ref().unwrap()
    }
}
impl DerefMut for Attached {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.inner.as_mut().unwrap()
    }
}
impl Drop for Attached {
    fn drop(&mut self) {
        let start = Instant::now();
        let loc = &self.loc;
        let port = loc.port;
        let mut pending = PENDING.lock().unwrap();
        if let Err(e) = loc.unplug() {
            eprintln!("[ds-life] detach_error port={port} {e:#}");
        }
        // Release the callback and server registration even on startup failure.
        drop(self.inner.take());
        loc.cancel();
        match wait_removed(loc) {
            Ok(()) => eprintln!(
                "[ds-life] released port={port} ms={}",
                start.elapsed().as_millis()
            ),
            Err(e) => {
                eprintln!(
                    "[ds-life] pending port={port} ms={} {e:#}",
                    start.elapsed().as_millis()
                );
                *pending = Some(Location {
                    port,
                    service: loc.service,
                    bus: loc.bus.clone(),
                    parent: loc.parent.clone(),
                });
            }
        }
    }
}
