//! One-shot wakeup. The control reader signals disposal, but never waits on or signals the child.
use std::io;
#[cfg(unix)]
use std::os::unix::{
    io::{AsRawFd, RawFd},
    net::UnixStream,
};
#[cfg(windows)]
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
#[cfg(windows)]
use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent};

#[cfg(unix)]
pub struct Cancel(UnixStream);
#[cfg(windows)]
pub struct Cancel(OwnedHandle);

#[cfg(unix)]
impl Cancel {
    pub fn pair() -> io::Result<(Self, Self)> {
        let (a, b) = UnixStream::pair()?;
        Ok((Self(a), Self(b)))
    }
    pub fn signal(self) -> io::Result<()> {
        self.0.shutdown(std::net::Shutdown::Write)
    }
    pub fn raw(&self) -> RawFd {
        self.0.as_raw_fd()
    }
    #[cfg(target_os = "macos")]
    pub fn wait(&self) -> io::Result<()> {
        use std::io::Read;
        (&self.0).read(&mut [0]).map(|_| ())
    }
}
#[cfg(windows)]
impl Cancel {
    pub fn pair() -> io::Result<(Self, Self)> {
        // An unnamed, non-inheritable manual-reset event preserves early cancellation.
        let event = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
        if event.is_null() {
            return Err(io::Error::last_os_error());
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(event) };
        Ok((Self(handle.try_clone()?), Self(handle)))
    }
    pub fn signal(self) -> io::Result<()> {
        if unsafe { SetEvent(self.raw()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    pub fn raw(&self) -> RawHandle {
        self.0.as_raw_handle()
    }
    pub fn wait(&self) -> io::Result<()> {
        use windows_sys::Win32::{
            Foundation::WAIT_OBJECT_0,
            System::Threading::{INFINITE, WaitForSingleObject},
        };
        if unsafe { WaitForSingleObject(self.raw(), INFINITE) } == WAIT_OBJECT_0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
}
