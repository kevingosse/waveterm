// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

package procmon

import (
	"math"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/procinfo"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestChildMapIgnoresReusedParentPid(t *testing.T) {
	procs := map[int32]*procinfo.SysProc{
		10: {Pid: 10, Ppid: 1, CreateTime: 1000},
		11: {Pid: 11, Ppid: 10, CreateTime: 2000},
		// its parent exited and pid 10 was given to the process above, which started later
		12: {Pid: 12, Ppid: 10, CreateTime: 500},
		13: {Pid: 13, Ppid: 13, CreateTime: 3000},
	}
	children := makeChildMap(procs)
	if len(children[10]) != 1 || children[10][0] != 11 {
		t.Fatalf("children of 10: got %v, want [11]", children[10])
	}
	if len(children[13]) != 0 {
		t.Fatalf("a process is not its own child: got %v", children[13])
	}
}

func TestReadSystemProcessesSeesThisProcess(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("windows only")
	}
	// burn some CPU so that the process has CPU time to report
	deadline := time.Now().Add(50 * time.Millisecond)
	for time.Now().Before(deadline) {
	}
	procs, err := procinfo.ReadSystemProcesses()
	if err != nil {
		t.Fatal(err)
	}
	self := procs[int32(os.Getpid())]
	if self == nil {
		t.Fatalf("pid %d not in a snapshot of %d processes", os.Getpid(), len(procs))
	}
	if self.Ppid != int32(os.Getppid()) {
		t.Errorf("ppid: got %d, want %d", self.Ppid, os.Getppid())
	}
	if self.NumThreads < 1 || self.NumHandles < 1 || self.PrivateBytes <= 0 || self.WorkingSet <= 0 {
		t.Errorf("implausible counters: %+v", self)
	}
	if self.CpuTimeMs < 10 {
		t.Errorf("cpu time: got %.1f ms after spinning for 50", self.CpuTimeMs)
	}
	age := time.Since(time.UnixMilli(self.CreateTime))
	if age < 0 || age > time.Hour {
		t.Errorf("create time %d is %v ago", self.CreateTime, age)
	}
}

func TestListFindsDescendants(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("windows only")
	}
	child := exec.Command("ping", "-n", "30", "127.0.0.1")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	defer child.Process.Kill()
	procs, err := procinfo.ReadSystemProcesses()
	if err != nil {
		t.Fatal(err)
	}
	tree := listTree(procs, makeChildMap(procs), int32(os.Getpid()))
	found := false
	for _, proc := range tree {
		if proc.Pid == int32(child.Process.Pid) {
			found = proc.Depth == 1 && strings.EqualFold(proc.Name, "ping.exe") && proc.CmdLine != ""
			if !found {
				t.Errorf("child listed as %+v", proc)
			}
		}
	}
	if !found {
		t.Fatalf("child %d not in the tree %+v", child.Process.Pid, tree)
	}
	start := time.Now()
	resp, err := List(t.Context(), wshrpc.CommandProcMonListData{})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("listed %d processes in %v", len(resp.Processes), time.Since(start))
}

// The view shows CPU as a share of one core by multiplying a sample with the processor count of the status.
func TestCpuTimesNumCpuIsShareOfOneCore(t *testing.T) {
	start := time.Now()
	w := &watch{blockId: "block", pid: 10, createTime: 1000, lastCpuMs: 500, lastSampled: start}
	m := &monitor{watches: map[string]*watch{w.blockId: w}}
	// three threads that never paused in two seconds
	procs := map[int32]*procinfo.SysProc{10: {Pid: 10, CreateTime: 1000, CpuTimeMs: 6500}}
	events, alive := m.sample(procs, start.Add(2*time.Second), float64(numCPU()))
	if !alive || len(events) != 1 {
		t.Fatalf("got %d events, alive %v", len(events), alive)
	}
	sample := events[0].Data.(wshrpc.ProcMonSample)
	perCore := sample.Cpu * float64(w.status().NumCpu)
	if math.Abs(perCore-300) > 0.01 {
		t.Errorf("got %.2f%% of one core, want 300%%", perCore)
	}
}
