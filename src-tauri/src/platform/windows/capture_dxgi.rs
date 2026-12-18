use crate::platform::Frame;
use rayon::prelude::*;
use windows::core::Interface;
use windows::Win32::Foundation::{HMODULE, RECT};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D,
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
    D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT, DXGI_FORMAT_R16G16B16A16_FLOAT};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, IDXGIOutput5, IDXGIResource,
    DXGI_OUTDUPL_FRAME_INFO,
};

const ACQUIRE_TIMEOUT_MS: u32 = 200;
const ACQUIRE_ATTEMPTS: u32 = 5;
const KNEE: f32 = 0.8;

fn half_to_f32(h: u16) -> f32 {
    let sign = ((h >> 15) & 1) as u32;
    let exp = ((h >> 10) & 0x1f) as u32;
    let mant = (h & 0x3ff) as u32;
    let bits = match exp {
        0 if mant == 0 => sign << 31,
        0 => {
            let mut e: i32 = -1;
            let mut m = mant;
            while m & 0x400 == 0 {
                m <<= 1;
                e -= 1;
            }
            let m = m & 0x3ff;
            (sign << 31) | (((e + 127 + 1 - 15) as u32) << 23) | (m << 13)
        }
        0x1f => (sign << 31) | (0xff << 23) | (mant << 13),
        _ => (sign << 31) | ((exp + 127 - 15) << 23) | (mant << 13),
    };
    f32::from_bits(bits)
}

fn tonemap(x: f32) -> f32 {
    if x <= KNEE {
        x
    } else {
        KNEE + (1.0 - KNEE) * (1.0 - (-(x - KNEE) / (1.0 - KNEE)).exp())
    }
}

fn srgb_encode(x: f32) -> f32 {
    if x <= 0.003_130_8 {
        12.92 * x
    } else {
        1.055 * x.powf(1.0 / 2.4) - 0.055
    }
}

pub fn scrgb_channel_to_srgb8(value: f32, white_nits: f32) -> u8 {
    let scale = 80.0 / white_nits.max(1.0);
    let linear = (value * scale).clamp(0.0, 10_000.0);
    let encoded = srgb_encode(tonemap(linear));
    (encoded.clamp(0.0, 1.0) * 255.0).round() as u8
}

fn rgba_from_scrgb(src: &[u8], w: u32, h: u32, row_pitch: usize, white_nits: f32) -> Vec<u8> {
    let width = w as usize;
    let mut out = vec![0u8; width * h as usize * 4];
    out.par_chunks_mut(width * 4)
        .enumerate()
        .for_each(|(y, row)| {
            let base = y * row_pitch;
            for (x, px) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                let at = base + x * 8;
                let mut channel = [0u8; 3];
                for (c, slot) in channel.iter_mut().enumerate() {
                    let lo = src[at + c * 2] as u16;
                    let hi = src[at + c * 2 + 1] as u16;
                    *slot = scrgb_channel_to_srgb8(half_to_f32(lo | (hi << 8)), white_nits);
                }
                px[0] = channel[0];
                px[1] = channel[1];
                px[2] = channel[2];
                px[3] = 255;
            }
        });
    out
}

fn output_for(rect: RECT) -> windows::core::Result<(IDXGIAdapter1, IDXGIOutput5)> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1()?;
        let mut a = 0u32;
        while let Ok(adapter) = factory.EnumAdapters1(a) {
            let mut o = 0u32;
            while let Ok(output) = adapter.EnumOutputs(o) {
                let desc = output.GetDesc()?;
                let c = desc.DesktopCoordinates;
                if c.left == rect.left
                    && c.top == rect.top
                    && c.right == rect.right
                    && c.bottom == rect.bottom
                {
                    return Ok((adapter, output.cast()?));
                }
                o += 1;
            }
            a += 1;
        }
        Err(windows::core::Error::empty())
    }
}

pub fn capture_monitor(rect: RECT, white_nits: f32) -> Result<Frame, String> {
    unsafe {
        let (adapter, output) = output_for(rect).map_err(|e| e.to_string())?;

        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        D3D11CreateDevice(
            &adapter,
            D3D_DRIVER_TYPE_UNKNOWN,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            Some(&[D3D_FEATURE_LEVEL_11_0]),
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .map_err(|e| e.to_string())?;
        let device = device.ok_or("No D3D11 device")?;
        let context = context.ok_or("No D3D11 context")?;

        let formats: [DXGI_FORMAT; 1] = [DXGI_FORMAT_R16G16B16A16_FLOAT];
        let dupl = output
            .DuplicateOutput1(&device, 0, &formats)
            .map_err(|e| e.to_string())?;

        let mut frame = None;
        for _ in 0..ACQUIRE_ATTEMPTS {
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource: Option<IDXGIResource> = None;
            match dupl.AcquireNextFrame(ACQUIRE_TIMEOUT_MS, &mut info, &mut resource) {
                Ok(()) => {
                    frame = resource;
                    break;
                }
                Err(_) => {
                    let _ = dupl.ReleaseFrame();
                }
            }
        }
        let texture: ID3D11Texture2D = frame
            .ok_or("Desktop Duplication produced no frame")?
            .cast()
            .map_err(|e| e.to_string())?;

        let mut desc = D3D11_TEXTURE2D_DESC::default();
        texture.GetDesc(&mut desc);
        let (w, h) = (desc.Width, desc.Height);

        let staging_desc = D3D11_TEXTURE2D_DESC {
            Usage: D3D11_USAGE_STAGING,
            BindFlags: 0,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            MiscFlags: 0,
            ..desc
        };
        let mut staging: Option<ID3D11Texture2D> = None;
        device
            .CreateTexture2D(&staging_desc, None, Some(&mut staging))
            .map_err(|e| e.to_string())?;
        let staging = staging.ok_or("No staging texture")?;

        context.CopyResource(&staging.cast::<ID3D11Resource>().unwrap(), &texture);

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        context
            .Map(
                &staging.cast::<ID3D11Resource>().unwrap(),
                0,
                D3D11_MAP_READ,
                0,
                Some(&mut mapped),
            )
            .map_err(|e| e.to_string())?;
        let pitch = mapped.RowPitch as usize;
        let src = std::slice::from_raw_parts(mapped.pData as *const u8, pitch * h as usize);
        let rgba = rgba_from_scrgb(src, w, h, pitch, white_nits);
        context.Unmap(&staging.cast::<ID3D11Resource>().unwrap(), 0);
        let _ = dupl.ReleaseFrame();

        Ok(Frame { w, h, rgba })
    }
}
