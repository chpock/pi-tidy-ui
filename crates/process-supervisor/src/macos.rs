use crate::Event;
use std::{
    io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd},
    process::Child,
    time::Instant,
};

pub struct Watch(OwnedFd);

impl Watch {
    pub fn new(child: &Child) -> io::Result<Self> {
        // Keep the direct child unreaped until our caller collects its status.
        let raw = unsafe { libc::kqueue() };
        if raw < 0 {
            return Err(io::Error::last_os_error());
        }
        let queue = Self(unsafe { OwnedFd::from_raw_fd(raw) });
        queue.add(child.id() as usize, libc::EVFILT_PROC, libc::NOTE_EXIT)?;
        Ok(queue)
    }
    fn add(&self, ident: usize, filter: i16, fflags: u32) -> io::Result<()> {
        let change = libc::kevent {
            ident,
            filter,
            flags: libc::EV_ADD | libc::EV_ONESHOT,
            fflags,
            data: 0,
            udata: std::ptr::null_mut(),
        };
        let rc = unsafe {
            libc::kevent(
                self.0.as_raw_fd(),
                &change,
                1,
                std::ptr::null_mut(),
                0,
                std::ptr::null(),
            )
        };
        if rc < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    pub fn wait(&self, cancel: Option<RawFd>, deadline: Option<Instant>) -> io::Result<Event> {
        if let Some(fd) = cancel {
            self.add(fd as usize, libc::EVFILT_READ, 0)?;
        }
        loop {
            let mut event = std::mem::MaybeUninit::<libc::kevent>::uninit();
            let timeout = deadline.map(|end| {
                let d = end.saturating_duration_since(Instant::now());
                libc::timespec {
                    tv_sec: d.as_secs() as _,
                    tv_nsec: d.subsec_nanos() as _,
                }
            });
            let rc = unsafe {
                libc::kevent(
                    self.0.as_raw_fd(),
                    std::ptr::null(),
                    0,
                    event.as_mut_ptr(),
                    1,
                    timeout
                        .as_ref()
                        .map_or(std::ptr::null(), std::ptr::from_ref),
                )
            };
            if rc < 0 {
                let e = io::Error::last_os_error();
                if e.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(e);
            }
            if rc == 0 {
                return Err(io::ErrorKind::TimedOut.into());
            }
            // One event was written by kevent.
            let event = unsafe { event.assume_init() };
            if event.flags & libc::EV_ERROR != 0 {
                return Err(io::Error::from_raw_os_error(event.data as i32));
            }
            match event.filter {
                libc::EVFILT_PROC if event.fflags & libc::NOTE_EXIT != 0 => return Ok(Event::Exit),
                libc::EVFILT_READ if cancel.is_some() => return Ok(Event::Dispose),
                _ => return Err(io::Error::other("unexpected kqueue notification")),
            }
        }
    }
}

pub fn controlled(
    mut cmd: std::process::Command,
    s: &mut crate::control::Session,
) -> io::Result<()> {
    let root = cmd.spawn()?;
    s.started(root.id());
    let budget = s.budget;
    let mut rescued = None;
    let (status, forced) = match crate::wait_direct(
        root,
        s.cancel.raw(),
        || s.closing(true),
        budget,
        &mut rescued,
    ) {
        Ok(pair) => pair,
        Err(e) => {
            if let Some((status, forced)) = rescued {
                s.exit(status, forced);
            }
            return Err(e);
        }
    };
    s.exit(status, forced);
    if !forced {
        s.cancel.wait()?;
        s.closing(false);
    }
    Ok(())
}
