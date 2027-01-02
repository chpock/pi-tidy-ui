use super::*;
use std::{
    fs::{File, TryLockError},
    io::{BufRead, BufReader},
    path::PathBuf,
};

struct Directory(PathBuf);
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn spawn_leaf() {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", "descendants::leaf", "--nocapture"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    loop {
        line.clear();
        assert_ne!(reader.read_line(&mut line).unwrap(), 0);
        if line.ends_with("locked\n") {
            break;
        }
    }
    // Leave the child alive when this root exits normally.
    drop(child);
}

#[test]
#[ignore = "payload for the post-root witness"]
fn leaf() {
    #[cfg(target_os = "linux")]
    assert_eq!(unsafe { libc::setsid() }, std::process::id() as i32);
    let dir = PathBuf::from(std::env::var_os("WITNESS_DIR").unwrap());
    let open = |name| {
        File::options()
            .read(true)
            .write(true)
            .open(dir.join(name))
            .unwrap()
    };
    let rescue = open("rescue");
    let lock = open("resource");
    lock.lock().unwrap();
    std::io::stdout().write_all(b"locked\n").unwrap();
    // No exit timer can impersonate cleanup. Unwinding the test or losing
    // its process releases this independent emergency lock.
    rescue.lock().unwrap();
    std::process::exit(0);
}

#[test]
fn disposal_after_natural_root_exit() {
    scenario_version(2, true, |p| {
        let path = std::env::temp_dir().join(format!("supervisor-journal-{}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        let dir = Directory(path);
        let rescue = File::create_new(dir.0.join("rescue")).unwrap();
        rescue.lock().unwrap();
        let resource = File::create_new(dir.0.join("resource")).unwrap();
        let mut request = start("spawn-leaf");
        request["body"]["env"].as_array_mut().unwrap().push(json!([
            native("WITNESS_DIR".as_ref()),
            native(dir.0.as_os_str())
        ]));
        p.send(request);
        p.receive("STARTED");
        let exit = p.receive("EXIT");
        assert_eq!(exit["code"], 37);
        assert_eq!(exit["forced"], false);
        p.receive("COLLECTED");
        assert!(matches!(resource.try_lock(), Err(TryLockError::WouldBlock)));
        p.dispose();
        let f = p.receive("FINAL");
        resource.try_lock().unwrap();
        assert_eq!(f["complete"], true);
        let j = &f["interventions"];
        assert_eq!(j["complete"], true);
        assert_eq!(j["omitted"], 0);
        let actions = j["actions"].as_array().unwrap();
        assert!(!actions.is_empty());
        let target = actions[0]["target"].as_u64().unwrap();
        assert!(target > 0);
        for (i, a) in actions.iter().enumerate() {
            assert_eq!(a["id"], i + 1);
            assert_eq!(a["phase"], "afterRootExit");
            assert_eq!(a["reason"], "dispose");
            assert_eq!(a["target"], target);
            #[cfg(target_os = "linux")]
            {
                assert_eq!(a["scope"], "member");
                assert_eq!(a["method"], "SIGKILL");
                assert_ne!(a["target"], 1);
            }
            #[cfg(windows)]
            {
                assert_eq!(actions.len(), 1);
                assert_eq!(a["scope"], "job");
                assert_eq!(a["method"], "TerminateJobObject");
                assert_eq!(a["before"]["active"], 1);
                assert_eq!(a["after"]["active"], 0);
            }
        }
        assert_eq!(actions[0]["result"], "accepted");
    });
}
