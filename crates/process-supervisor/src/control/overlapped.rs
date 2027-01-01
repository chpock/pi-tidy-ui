//! Windows lifetime and receipt pipes are inherited overlapped handles. The
//! command reader remains synchronous and never owns a lifecycle wait.
use super::{Shared, seal};
use crate::cancel::Cancel;
use std::{
    fs::File,
    io::{self, Write},
    os::windows::io::{AsHandle, AsRawHandle, OwnedHandle, RawHandle},
    ptr::null_mut,
    sync::mpsc,
    thread,
};
use windows_sys::{
    Wdk::Storage::FileSystem::{
        FILE_MODE_INFORMATION, FILE_SYNCHRONOUS_IO_ALERT, FILE_SYNCHRONOUS_IO_NONALERT,
        FileModeInformation, NtQueryInformationFile,
    },
    Win32::{
        Foundation::{ERROR_IO_PENDING, STATUS_PENDING, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Storage::FileSystem::{ReadFile, WriteFile},
        System::{
            IO::{CancelIoEx, GetOverlappedResult, IO_STATUS_BLOCK, OVERLAPPED},
            Threading::{INFINITE, WaitForMultipleObjects, WaitForSingleObject},
        },
    },
};

// A synchronous ReadFile could block before HELLO. Query the inherited file
// object before issuing any I/O, when there are no competing completions.
fn require_async(pipe: RawHandle) -> io::Result<()> {
    let mut mode = FILE_MODE_INFORMATION::default();
    let mut io = IO_STATUS_BLOCK::default();
    let status = unsafe {
        let status = NtQueryInformationFile(
            pipe,
            &raw mut io,
            (&raw mut mode).cast(),
            size_of_val(&mode) as u32,
            FileModeInformation,
        );
        if status == STATUS_PENDING {
            if WaitForSingleObject(pipe, INFINITE) != WAIT_OBJECT_0 {
                std::process::abort();
            }
            io.Anonymous.Status
        } else {
            status
        }
    };
    if status != 0 || mode.Mode & (FILE_SYNCHRONOUS_IO_ALERT | FILE_SYNCHRONOUS_IO_NONALERT) != 0 {
        return Err(io::ErrorKind::Unsupported.into());
    }
    Ok(())
}

pub(super) struct Writer(File);
impl Writer {
    pub fn new(pipe: File) -> io::Result<Self> {
        require_async(pipe.as_raw_handle())?;
        Ok(Self(pipe))
    }
}
impl Write for Writer {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let pipe = self.0.as_raw_handle();
        let (event, _) = Cancel::pair()?;
        let mut op = OVERLAPPED {
            hEvent: event.raw(),
            ..Default::default()
        };
        let mut count = 0;
        // This dedicated writer waits for completion before the borrowed
        // frame or operation can move. No standard stream lock is held.
        unsafe {
            if WriteFile(
                pipe,
                data.as_ptr(),
                data.len() as u32,
                null_mut(),
                &raw mut op,
            ) == 0
            {
                let e = io::Error::last_os_error();
                if e.raw_os_error() != Some(ERROR_IO_PENDING as i32) {
                    return Err(e);
                }
            }
            if GetOverlappedResult(pipe, &raw const op, &mut count, 1) == 0 {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(count as usize)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// A one-byte read on a direction reserved for silence completes on peer
// disconnect or invalid input. The event stays signaled even when the worker
// has not yet run, so admission can check it independently of scheduling.
struct Watch {
    event: Cancel,
    stop: Option<Cancel>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Watch {
    fn new(file: OwnedHandle, gate: Shared, reason: &'static str) -> io::Result<Self> {
        require_async(file.as_raw_handle())?;
        let (event, signal) = Cancel::pair()?;
        let (stop, shutdown) = Cancel::pair()?;
        let (tx, rx) = mpsc::channel();
        let worker = thread::Builder::new().spawn(move || {
            let pipe = file.as_raw_handle();
            let mut byte = 0u8;
            let mut op = OVERLAPPED {
                hEvent: signal.raw(),
                ..Default::default()
            };
            let handles = [signal.raw(), shutdown.raw()];
            // Keep both stack slots at their original addresses until the
            // kernel completes this read, including the cancellation path.
            let pending = unsafe {
                ReadFile(pipe, &raw mut byte, 1, null_mut(), &raw mut op) == 0
                    && io::Error::last_os_error().raw_os_error() == Some(ERROR_IO_PENDING as i32)
            };
            if !pending {
                seal(&gate, reason);
                let _ = tx.send(());
                return;
            }
            let _ = tx.send(());
            let ready = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
            let mut n = 0;
            unsafe {
                // Never cancel the simultaneous receipt write on this pipe.
                CancelIoEx(pipe, &raw const op);
                GetOverlappedResult(pipe, &raw const op, &mut n, 1);
            }
            if ready != WAIT_OBJECT_0 + 1 {
                seal(&gate, reason);
            }
        })?;
        let watch = Self {
            event,
            stop: Some(stop),
            worker: Some(worker),
        };
        rx.recv().map_err(io::Error::other)?;
        Ok(watch)
    }
    fn lost(&self) -> bool {
        unsafe { WaitForSingleObject(self.event.raw(), 0) != WAIT_TIMEOUT }
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() {
            let _ = stop.signal();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

pub(super) struct Monitor {
    owner: Watch,
    receipt: Watch,
}
impl Monitor {
    pub fn new(gate: &Shared) -> io::Result<Self> {
        let owner = Watch::new(
            io::stdin().as_handle().try_clone_to_owned()?,
            gate.clone(),
            "ownerLost",
        )?;
        let receipt = Watch::new(
            io::stdout().as_handle().try_clone_to_owned()?,
            gate.clone(),
            "receiptLost",
        )?;
        Ok(Self { owner, receipt })
    }
    pub fn loss(&self) -> Option<&'static str> {
        if self.owner.lost() {
            Some("ownerLost")
        } else if self.receipt.lost() {
            Some("receiptLost")
        } else {
            None
        }
    }
}
