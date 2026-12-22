//! Read only the XUSB companion belonging to this output session. XInput slot
//! numbers can change and VID/PID alone cannot establish device ownership.
use flexinput_devices::devnode;
use flexinput_hidmaestro::identity;
use std::{fs::File, io, os::windows::io::AsRawHandle};
use windows_sys::{core::GUID, Win32::System::IO::DeviceIoControl};

pub(crate) const XUSB: GUID = GUID::from_u128(0xEC87F1E3_C13B_4100_B5F7_8B84D54260CB);

pub struct Readback(File);

pub(crate) fn owned_companion(ids: &[String]) -> Option<&str> {
    let mut ids = ids.iter().filter(|id| {
        let mut parts = id.split('\\');
        parts.next().is_some_and(|s| s.eq_ignore_ascii_case("SWD"))
            && parts
                .next()
                .is_some_and(|s| s.eq_ignore_ascii_case("HIDMAESTRO"))
            && parts.next().is_some_and(identity::is_ours)
            && parts.next().is_none()
    });
    let id = ids.next()?;
    ids.next().is_none().then_some(id)
}

impl Readback {
    pub fn open(protected: &[String]) -> Option<Self> {
        Self::open_checked(protected).ok()
    }

    pub(crate) fn open_checked(protected: &[String]) -> io::Result<Self> {
        let id = owned_companion(protected).ok_or(io::ErrorKind::InvalidInput)?;
        let path = devnode::interface_list(&XUSB)
            .into_iter()
            .find(|path| {
                devnode::interface_instance_id(path).is_some_and(|s| s.eq_ignore_ascii_case(id))
            })
            .ok_or(io::ErrorKind::NotFound)?;
        // Both GET codes require FILE_READ_ACCESS | FILE_WRITE_ACCESS. Keep
        // the standard shared open, and never issue a SET or a WAIT request.
        File::options().read(true).write(true).open(path).map(Self)
    }

    fn get<const N: usize>(&self, code: u32) -> io::Result<[u8; N]> {
        let mut data = [0u8; N];
        let mut len = 0;
        // SAFETY: HMXInput's synchronous GET handler ignores the request
        // payload. The output array and length live until the call returns.
        let ok = unsafe {
            DeviceIoControl(
                self.0.as_raw_handle(),
                code,
                std::ptr::null(),
                0,
                data.as_mut_ptr().cast(),
                N as u32,
                &mut len,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        if len as usize != N {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        Ok(data)
    }

    /// GamepadCapabilities0102 from the bundled XUSB model.
    pub fn masks(&self, right: bool) -> Option<[u16; 2]> {
        let bytes = self.get::<36>(0x8000_E004).ok()?;
        Some(pair(&bytes, 20, right).map(|v| v as u16))
    }

    /// HIDMaestro v2.0.1 driver/companion.c::BuildXusbStateForGetState.
    pub fn read(&self, right: bool) -> Option<[i16; 2]> {
        let data = self.get::<29>(0x8000_E00C).ok()?;
        (data[..3] == [3, 1, 1]).then(|| pair(&data, 15, right))
    }

    pub(crate) fn pad(&self) -> Option<crate::engine::PadState> {
        decode(&self.get::<29>(0x8000_E00C).ok()?)
    }
}

fn decode(data: &[u8; 29]) -> Option<crate::engine::PadState> {
    let [left_x, left_y] = pair(data, 15, false);
    let [right_x, right_y] = pair(data, 15, true);
    (data[..3] == [3, 1, 1]).then(|| crate::engine::PadState {
        buttons: u16::from_le_bytes([data[11], data[12]]),
        left_trigger: data[13],
        right_trigger: data[14],
        left_x,
        left_y,
        right_x,
        right_y,
        ..Default::default()
    })
}

fn pair(data: &[u8], base: usize, right: bool) -> [i16; 2] {
    let start = base + if right { 4 } else { 0 };
    [start, start + 2].map(|i| i16::from_le_bytes([data[i], data[i + 1]]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_xusb_read_requires_the_get_state_header() {
        let mut data = [0; 29];
        assert!(decode(&data).is_none());
        data[..3].copy_from_slice(&[3, 1, 1]);
        data[11..17].copy_from_slice(&[1, 16, 57, 199, 0, 128]);
        let pad = decode(&data).unwrap();
        assert_eq!(
            (pad.buttons, pad.left_trigger, pad.right_trigger, pad.left_x),
            (0x1001, 57, 199, -32768)
        );
    }

    #[test]
    fn only_a_single_owned_companion_is_eligible() {
        let owned = r"SWD\HIDMAESTRO\MS1234".to_string();
        let mut ids = vec![
            r"SWD\HIDMAESTRO_KBM\MS123".into(),
            r"SWD\HIDMAESTRO\FX000".into(),
        ];
        assert_eq!(owned_companion(&ids), None);
        ids.push(owned.clone());
        assert_eq!(owned_companion(&ids), Some(owned.as_str()));
        ids.push(r"SWD\HIDMAESTRO\MS999".into());
        assert_eq!(owned_companion(&ids), None);
    }

    #[test]
    fn state_reader_keeps_signed_low_bits_on_both_sticks() {
        let mut data = [0u8; 29];
        data[15..23].copy_from_slice(&[1, 0, 0, 128, 255, 127, 255, 255]);
        assert_eq!(pair(&data, 15, false), [1, -32768]);
        assert_eq!(pair(&data, 15, true), [32767, -1]);
    }
}
