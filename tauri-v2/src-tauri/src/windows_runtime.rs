use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

pub(super) struct Mta;

impl Mta {
    pub(super) fn initialize() -> windows::core::Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for Mta {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}
