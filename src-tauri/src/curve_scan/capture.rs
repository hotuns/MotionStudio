//! Window-only capture on the scan worker. Keep the Windows capture indicator.
//! Only narrow horizontal strips are copied from the GPU for visual analysis.
use super::analysis::{Frame, ROWS, WIDTH};
use std::marker::PhantomData;
use windows::{
    core::{factory, Interface},
    Graphics::{
        Capture::{
            Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
            GraphicsCaptureSession,
        },
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::{HMODULE, HWND},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            Dxgi::{
                Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC},
                IDXGIDevice,
            },
        },
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
            RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
        },
    },
};

const FAILED: &str = "capture_failed";
const UNSUPPORTED: &str = "capture_unsupported";
const TAPS: usize = 3;

// COM initialization and teardown must occur on the same thread, after all
// WinRT objects have been released. This also makes Capture non-Send.
struct Apartment(PhantomData<*mut ()>);
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

pub(super) struct Capture {
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    context: ID3D11DeviceContext,
    staging: ID3D11Texture2D,
    size: SizeInt32,
    strips: [D3D11_BOX; ROWS],
    _apartment: Apartment,
}

impl Capture {
    pub(super) fn open(hwnd: windows_sys::Win32::Foundation::HWND) -> Result<Self, &'static str> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| UNSUPPORTED)?;
        let apartment = Apartment(PhantomData);
        if !GraphicsCaptureSession::IsSupported().unwrap_or(false) {
            return Err(UNSUPPORTED);
        }
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(|_| UNSUPPORTED)?;
        let item = unsafe { interop.CreateForWindow::<GraphicsCaptureItem>(HWND(hwnd)) }
            .map_err(|_| FAILED)?;
        let size = item.Size().map_err(|_| FAILED)?;
        let strips = regions(size)?;
        let width = strips[0].right - strips[0].left;
        let (device, context, staging) = create_device(width).map_err(|_| FAILED)?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )
        .map_err(|_| FAILED)?;
        let session = pool.CreateCaptureSession(&item).map_err(|_| {
            let _ = pool.Close();
            FAILED
        })?;
        let capture = Self {
            session,
            pool,
            context,
            staging,
            size,
            strips,
            _apartment: apartment,
        };
        // Optional on versions before Windows 10 2004.
        let _ = capture.session.SetIsCursorCaptureEnabled(false);
        capture.session.StartCapture().map_err(|_| FAILED)?;
        Ok(capture)
    }

    pub(super) fn next(&mut self) -> Result<Option<Frame>, &'static str> {
        let frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            // WinRT returns S_OK with a null interface if the queue is empty.
            // windows-core 0.62 maps that combination to Error::empty().
            Err(e) if e.code().is_ok() => return Ok(None),
            Err(_) => return Err(FAILED),
        };
        let result = self.read(&frame);
        frame.Close().map_err(|_| FAILED)?;
        result.map(Some)
    }

    fn read(&self, frame: &Direct3D11CaptureFrame) -> Result<Frame, &'static str> {
        if frame.ContentSize().map_err(|_| FAILED)? != self.size {
            return Err("window_size");
        }
        let time_100ns = frame.SystemRelativeTime().map_err(|_| FAILED)?.Duration;
        let surface = frame.Surface().map_err(|_| FAILED)?;
        let access = surface
            .cast::<IDirect3DDxgiInterfaceAccess>()
            .map_err(|_| FAILED)?;
        let texture = unsafe { access.GetInterface::<ID3D11Texture2D>() }.map_err(|_| FAILED)?;
        // Pool dimensions and format are fixed. Verify the source texture before
        // issuing copies, as CopySubresourceRegion has no error return value.
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { texture.GetDesc(&mut desc) };
        if desc.Width != self.size.Width as u32
            || desc.Height != self.size.Height as u32
            || desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM
            || desc.SampleDesc.Count != 1
        {
            return Err(FAILED);
        }
        for (index, strip) in self.strips.iter().enumerate() {
            unsafe {
                self.context.CopySubresourceRegion(
                    &self.staging,
                    0,
                    0,
                    (index * TAPS) as u32,
                    0,
                    &texture,
                    0,
                    Some(strip),
                )
            };
        }
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.context
                .Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
        }
        .map_err(|_| FAILED)?;
        let width = self.strips[0].right - self.strips[0].left;
        let pixels = unsafe { sample(&mapped, width as usize) };
        unsafe { self.context.Unmap(&self.staging, 0) };
        Ok(Frame {
            time_100ns,
            pixels: pixels?,
        })
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn create_device(
    width: u32,
) -> windows::core::Result<(IDirect3DDevice, ID3D11DeviceContext, ID3D11Texture2D)> {
    let (mut device, mut context, mut staging) = (None, None, None);
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )?;
        let device = device.ok_or_else(windows::core::Error::empty)?;
        let winrt = CreateDirect3D11DeviceFromDXGIDevice(&device.cast::<IDXGIDevice>()?)?
            .cast::<IDirect3DDevice>()?;
        device.CreateTexture2D(
            &D3D11_TEXTURE2D_DESC {
                Width: width,
                Height: (ROWS * TAPS) as u32,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                ..Default::default()
            },
            None,
            Some(&mut staging),
        )?;
        Ok((
            winrt,
            context.ok_or_else(windows::core::Error::empty)?,
            staging.ok_or_else(windows::core::Error::empty)?,
        ))
    }
}

fn regions(size: SizeInt32) -> Result<[D3D11_BOX; ROWS], &'static str> {
    if !(640..=16384).contains(&size.Width) || !(360..=16384).contains(&size.Height) {
        return Err("window_size");
    }
    let w = size.Width as u32;
    let h = size.Height as u32;
    // 60% of the width, spanning the central third of the screen vertically.
    // Skip the center line to avoid a stationary crosshair.
    Ok(std::array::from_fn(|i| {
        let slot = (i + usize::from(i >= ROWS.div_ceil(2))) as u32;
        let top = h * (34 + slot * 3) / 100;
        D3D11_BOX {
            left: w / 5,
            right: w - w / 5,
            top,
            bottom: top + TAPS as u32,
            front: 0,
            back: 1,
        }
    }))
}

/// The mapped texture must contain ROWS * TAPS readable BGRA8 scanlines, each
/// at least width pixels wide. Keep row padding out of the borrowed slices.
unsafe fn sample(mapped: &D3D11_MAPPED_SUBRESOURCE, width: usize) -> Result<Vec<u8>, &'static str> {
    let pitch = mapped.RowPitch as usize;
    if mapped.pData.is_null() || pitch < width * 4 || width < WIDTH {
        return Err(FAILED);
    }
    let mut pixels = Vec::with_capacity(ROWS * WIDTH);
    for i in 0..ROWS {
        let lines: [&[u8]; TAPS] = std::array::from_fn(|tap| {
            let offset = (i * TAPS + tap) * pitch;
            unsafe { std::slice::from_raw_parts(mapped.pData.cast::<u8>().add(offset), width * 4) }
        });
        for x in 0..WIDTH {
            let start = x * width / WIDTH;
            let end = (x + 1) * width / WIDTH;
            let mut luminance = 0u32;
            for line in lines {
                for bgr in line[4 * start..4 * end].chunks_exact(4) {
                    luminance += 29 * bgr[0] as u32 + 150 * bgr[1] as u32 + 77 * bgr[2] as u32;
                }
            }
            pixels.push((luminance / (256 * TAPS * (end - start)) as u32) as u8);
        }
    }
    Ok(pixels)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_stay_inside_window_and_avoid_reticle() {
        for (w, h) in [(640, 360), (1921, 1081), (3840, 2160), (5120, 1440)] {
            let strips = regions(SizeInt32 {
                Width: w,
                Height: h,
            })
            .unwrap();
            let (w, h) = (w as u32, h as u32);
            for strip in strips {
                assert!(strip.right <= w && strip.bottom <= h);
                assert!(strip.right - strip.left >= WIDTH as u32);
                assert!(strip.bottom < h / 2 || strip.top > h / 2);
            }
        }
        assert!(regions(SizeInt32 {
            Width: 639,
            Height: 360
        })
        .is_err());
    }

    #[test]
    fn bgra_sampling_ignores_padding_and_blends_each_strip() {
        let width = WIDTH * 2;
        let pitch = width * 4 + 32;
        let mut bytes = vec![255u8; ROWS * TAPS * pitch];
        for (i, line) in bytes.chunks_exact_mut(pitch).enumerate() {
            for (x, pixel) in line[..width * 4].chunks_exact_mut(4).enumerate() {
                let value = (i + x % 2 * 2) as u8;
                pixel.copy_from_slice(&[value, value, value, 0]);
            }
        }
        let mapped = D3D11_MAPPED_SUBRESOURCE {
            pData: bytes.as_mut_ptr().cast(),
            RowPitch: pitch as u32,
            ..Default::default()
        };
        let result = unsafe { sample(&mapped, width) }.unwrap();
        assert_eq!(result.len(), ROWS * WIDTH);
        for (i, strip) in result.chunks_exact(WIDTH).enumerate() {
            assert!(strip.iter().all(|value| *value == (i * TAPS + 2) as u8));
        }
    }
}
