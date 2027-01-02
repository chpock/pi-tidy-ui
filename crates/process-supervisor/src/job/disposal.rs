//! Exercise the native disposal path at two deterministic boundaries. Neither
//! probe substitutes a Win32 result or changes the Job's termination handle.
use super::*;
use crate::journal::Journal;
use std::{cell::OnceCell, time::Duration};

#[derive(Default)]
pub(super) struct Probe {
    pub(super) list_handle: Option<OwnedHandle>,
    late: Option<OnceCell<OwnedHandle>>,
}

impl Probe {
    pub(super) fn after_capture(&self, job: &Job) {
        if let Some(slot) = &self.late {
            slot.set(live_member(job)).unwrap();
            let counts = job.accounting().unwrap();
            assert_eq!((counts.ActiveProcesses, counts.TotalProcesses), (2, 2));
        }
    }
}

fn live_member(job: &Job) -> OwnedHandle {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    // The existing fixture exits 0 on its own deadline, never the exit code
    // 1 required below for explicit Job termination.
    cmd.args(["--ignored", "--exact", "job::tests::descendant"]);
    let member = job.spawn(&cmd).unwrap();
    unsafe {
        let mut belongs = 0;
        check(IsProcessInJob(
            member.as_raw_handle(),
            job.handle.as_raw_handle(),
            &mut belongs,
        ))
        .unwrap();
        assert_ne!(belongs, 0);
        assert_eq!(WaitForSingleObject(member.as_raw_handle(), 0), WAIT_TIMEOUT);
    }
    member
}

fn verify_disposal(job: &Job, expected: &str) -> io::Error {
    let original = live_member(job);
    let mut journal = Journal::enabled().unwrap();
    journal.job_armed();
    journal.closing(Some("dispose"));
    let end = Instant::now() + Duration::from_secs(4);
    let failure = job
        .terminate_recorded(end, false, &mut journal)
        .unwrap_err();
    // Use the creation handles, not the captured list. Keep the Job open so
    // KILL_ON_JOB_CLOSE cannot make a skipped TerminateJobObject look correct.
    let late = job.probe.late.as_ref().map(|slot| slot.get().unwrap());
    for member in std::iter::once(&original).chain(late) {
        unsafe {
            assert_eq!(
                WaitForSingleObject(member.as_raw_handle(), remaining(end).unwrap()),
                WAIT_OBJECT_0
            );
            let mut code = 0;
            check(GetExitCodeProcess(member.as_raw_handle(), &mut code)).unwrap();
            assert_eq!(code, 1);
        }
    }
    let counts = job.accounting().unwrap();
    assert_eq!(counts.ActiveProcesses, 0);
    assert_eq!(counts.TotalProcesses, if late.is_some() { 2 } else { 1 });
    let record = serde_json::to_value(journal).unwrap();
    assert_eq!(record["complete"], false);
    assert_eq!(record["omitted"], 0);
    assert_eq!(record["killOnJobClose"], "armed");
    assert_eq!(record["actions"].as_array().unwrap().len(), 1);
    let action = &record["actions"][0];
    assert_eq!(action["method"], "TerminateJobObject");
    assert_eq!(action["scope"], "job");
    assert_eq!(action["result"], "accepted");
    assert_eq!(action["before"]["active"], 1);
    assert_eq!(action["before"]["total"], 1);
    assert_eq!(action["membership"], expected);
    if late.is_some() {
        assert_eq!(action["after"]["total"], 2);
    } else {
        assert_eq!(action.get("after"), Some(&serde_json::Value::Null));
    }
    failure
}

#[test]
fn list_access_denied_still_terminates_and_retains_accounting() {
    let mut job = Job::new().unwrap();
    let mut restricted = null_mut();
    unsafe {
        let this = GetCurrentProcess();
        // Zero access, without DUPLICATE_SAME_ACCESS. Only the process-list
        // query uses this duplicate; initial accounting must still succeed.
        check(DuplicateHandle(
            this,
            job.handle.as_raw_handle(),
            this,
            &mut restricted,
            0,
            0,
            0,
        ))
        .unwrap();
        job.probe.list_handle = Some(own(restricted).unwrap());
    }
    let failure = verify_disposal(&job, "unknown");
    assert_eq!(failure.raw_os_error(), Some(ERROR_ACCESS_DENIED as i32));
}

#[test]
fn late_member_is_terminated_but_invalidates_capture() {
    let mut job = Job::new().unwrap();
    job.probe.late = Some(OnceCell::new());
    let failure = verify_disposal(&job, "drift");
    assert_eq!(failure.kind(), io::ErrorKind::Other);
}
