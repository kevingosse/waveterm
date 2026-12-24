// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

// Package procmon samples local processes for the process monitor widget. Each monitoring block watches one
// process. Every second, all watched processes are read from one system-wide snapshot and their samples published as
// procmon events scoped to their block. The events are persisted, so a block that is drawn again (after a tab was
// unloaded, or a reload) gets its history back, and sampling does not depend on the tab's timers, which are
// throttled while it is hidden.
package procmon

import (
	"context"
	"fmt"
	"log"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/util/procinfo"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshrpc/wshclient"
)

const (
	SampleInterval = 1 * time.Second
	// an hour of samples at one a second
	PersistSamples = 3600
	// the full command line is kept for processes under a terminal; elsewhere it only helps tell processes apart
	ListCmdLineMaxLen = 300
)

type watch struct {
	blockId     string
	pid         int32
	createTime  int64
	name        string
	exited      bool
	lastCpuMs   float64
	lastSampled time.Time
}

type monitor struct {
	lock    sync.Mutex
	watches map[string]*watch
	running bool
}

var mon = &monitor{watches: make(map[string]*watch)}

func InitProcMon() {
	rpcClient := wshclient.GetBareRpcClient()
	rpcClient.EventListener.On(wps.Event_BlockClose, handleBlockCloseEvent)
	wshclient.EventSubCommand(rpcClient, wps.SubscriptionRequest{
		Event:     wps.Event_BlockClose,
		AllScopes: true,
	}, nil)
}

func handleBlockCloseEvent(event *wps.WaveEvent) {
	blockId, ok := event.Data.(string)
	if !ok {
		return
	}
	if mon.removeWatch(blockId) {
		wps.Broker.ClearEventHistory(wps.Event_ProcMon, blockScope(blockId))
	}
}

func blockScope(blockId string) string {
	return waveobj.MakeORef(waveobj.OType_Block, blockId).String()
}

// numCPU is what a sample's CPU percentage is relative to. Clients turn it into a percentage of one processor with the
// number they get from here, which has to be the same one.
func numCPU() int {
	return max(runtime.NumCPU(), 1)
}

func (w *watch) status() *wshrpc.ProcMonStatus {
	return &wshrpc.ProcMonStatus{
		Pid:        w.pid,
		CreateTime: w.createTime,
		Name:       w.name,
		Exited:     w.exited,
		NumCpu:     numCPU(),
	}
}

// Watch makes data.BlockId monitor a process, replacing what it monitored before. Asking again for the process a
// block already monitors leaves its samples alone, so a block that is drawn again can simply ask.
func Watch(ctx context.Context, data wshrpc.CommandProcMonWatchData) (*wshrpc.ProcMonStatus, error) {
	if data.BlockId == "" {
		return nil, fmt.Errorf("blockid is required")
	}
	if data.Pid <= 0 {
		return nil, fmt.Errorf("invalid pid %d", data.Pid)
	}
	if status := mon.getStatus(data); status != nil {
		return status, nil
	}
	procs, err := procinfo.ReadSystemProcesses()
	if err != nil {
		return nil, err
	}
	proc := procs[data.Pid]
	if proc == nil || (data.CreateTime != 0 && proc.CreateTime != data.CreateTime) {
		if mon.removeWatch(data.BlockId) {
			wps.Broker.ClearEventHistory(wps.Event_ProcMon, blockScope(data.BlockId))
		}
		return &wshrpc.ProcMonStatus{
			Pid:        data.Pid,
			CreateTime: data.CreateTime,
			Exited:     true,
			NumCpu:     numCPU(),
		}, nil
	}
	w := &watch{
		blockId:     data.BlockId,
		pid:         proc.Pid,
		createTime:  proc.CreateTime,
		name:        proc.Name,
		lastCpuMs:   proc.CpuTimeMs,
		lastSampled: time.Now(),
	}
	if mon.setWatch(w) {
		wps.Broker.ClearEventHistory(wps.Event_ProcMon, blockScope(data.BlockId))
	}
	return w.status(), nil
}

func (m *monitor) getStatus(data wshrpc.CommandProcMonWatchData) *wshrpc.ProcMonStatus {
	m.lock.Lock()
	defer m.lock.Unlock()
	w := m.watches[data.BlockId]
	if w == nil || w.pid != data.Pid || (data.CreateTime != 0 && data.CreateTime != w.createTime) {
		return nil
	}
	return w.status()
}

// setWatch returns whether it replaced another watch.
func (m *monitor) setWatch(w *watch) bool {
	m.lock.Lock()
	defer m.lock.Unlock()
	_, replaced := m.watches[w.blockId]
	m.watches[w.blockId] = w
	if !m.running {
		m.running = true
		go m.run()
	}
	return replaced
}

func (m *monitor) removeWatch(blockId string) bool {
	m.lock.Lock()
	defer m.lock.Unlock()
	_, found := m.watches[blockId]
	delete(m.watches, blockId)
	return found
}

func (m *monitor) run() {
	defer func() {
		if panichandler.PanicHandler("procmon.run", recover()) == nil {
			return
		}
		m.lock.Lock()
		defer m.lock.Unlock()
		m.running = false
	}()
	for {
		time.Sleep(SampleInterval)
		procs, err := procinfo.ReadSystemProcesses()
		if err != nil {
			log.Printf("procmon: %v\n", err)
		}
		events, keepRunning := m.sample(procs, time.Now(), float64(numCPU()))
		for _, event := range events {
			wps.Broker.Publish(event)
		}
		if !keepRunning {
			return
		}
	}
}

// sample returns the events to publish, and whether any watched process is still alive. procs is nil when the
// snapshot failed, which says nothing about whether the processes are alive.
func (m *monitor) sample(procs map[int32]*procinfo.SysProc, now time.Time, numCPU float64) ([]wps.WaveEvent, bool) {
	m.lock.Lock()
	defer m.lock.Unlock()
	var events []wps.WaveEvent
	anyAlive := false
	for _, w := range m.watches {
		if w.exited {
			continue
		}
		anyAlive = true
		if procs == nil {
			continue
		}
		sample := wshrpc.ProcMonSample{Ts: now.UnixMilli(), Pid: w.pid, CreateTime: w.createTime}
		proc := procs[w.pid]
		if proc == nil || proc.CreateTime != w.createTime {
			w.exited = true
			sample.Exited = true
		} else {
			elapsedMs := float64(now.Sub(w.lastSampled).Milliseconds())
			if elapsedMs > 0 {
				sample.Cpu = max(0, (proc.CpuTimeMs-w.lastCpuMs)/elapsedMs/numCPU*100)
			}
			sample.PrivateBytes = proc.PrivateBytes
			sample.WorkingSet = proc.WorkingSet
			sample.Threads = proc.NumThreads
			sample.Handles = proc.NumHandles
			w.lastCpuMs = proc.CpuTimeMs
			w.lastSampled = now
		}
		events = append(events, wps.WaveEvent{
			Event:   wps.Event_ProcMon,
			Scopes:  []string{blockScope(w.blockId)},
			Data:    sample,
			Persist: PersistSamples,
		})
	}
	if !anyAlive {
		m.running = false
	}
	return events, anyAlive
}

// List returns the processes on the machine, and for each requested terminal block its shell followed by the shell's
// descendants.
func List(ctx context.Context, data wshrpc.CommandProcMonListData) (*wshrpc.ProcMonListResponse, error) {
	procs, err := procinfo.ReadSystemProcesses()
	if err != nil {
		return nil, err
	}
	children := makeChildMap(procs)
	rtn := &wshrpc.ProcMonListResponse{
		Terms:     make([]wshrpc.ProcMonTermProcs, 0, len(data.BlockIds)),
		Processes: make([]wshrpc.ProcMonProcess, 0, len(procs)),
	}
	for _, blockId := range data.BlockIds {
		term := wshrpc.ProcMonTermProcs{BlockId: blockId}
		shellPid, err := blockcontroller.GetLocalShellPid(blockId)
		if err != nil {
			term.Error = err.Error()
		} else if procs[shellPid] == nil {
			term.Error = "the shell has exited"
		} else {
			term.ShellPid = shellPid
			term.Processes = listTree(procs, children, shellPid)
		}
		rtn.Terms = append(rtn.Terms, term)
	}
	for _, proc := range procs {
		listed := makeListedProc(proc, 0)
		if len(listed.CmdLine) > ListCmdLineMaxLen {
			listed.CmdLine = strings.ToValidUTF8(listed.CmdLine[:ListCmdLineMaxLen], "")
		}
		rtn.Processes = append(rtn.Processes, listed)
	}
	sort.Slice(rtn.Processes, func(i, j int) bool {
		return rtn.Processes[i].Pid < rtn.Processes[j].Pid
	})
	return rtn, nil
}

// makeChildMap maps each pid to its children's. A parent pid is only a pid: when the parent has exited, another
// process can have been given its pid since, so a parent that started after its child is not the child's parent.
func makeChildMap(procs map[int32]*procinfo.SysProc) map[int32][]int32 {
	children := make(map[int32][]int32)
	for _, proc := range procs {
		parent := procs[proc.Ppid]
		if parent == nil || parent.Pid == proc.Pid || parent.CreateTime > proc.CreateTime {
			continue
		}
		children[parent.Pid] = append(children[parent.Pid], proc.Pid)
	}
	for _, pids := range children {
		sort.Slice(pids, func(i, j int) bool {
			return procs[pids[i]].CreateTime < procs[pids[j]].CreateTime
		})
	}
	return children
}

func listTree(procs map[int32]*procinfo.SysProc, children map[int32][]int32, rootPid int32) []wshrpc.ProcMonProcess {
	var rtn []wshrpc.ProcMonProcess
	// create times have a millisecond resolution, so the check in makeChildMap cannot rule out a cycle
	visited := make(map[int32]bool)
	var visit func(pid int32, depth int)
	visit = func(pid int32, depth int) {
		if visited[pid] {
			return
		}
		visited[pid] = true
		rtn = append(rtn, makeListedProc(procs[pid], depth))
		for _, childPid := range children[pid] {
			visit(childPid, depth+1)
		}
	}
	visit(rootPid, 0)
	return rtn
}

func makeListedProc(proc *procinfo.SysProc, depth int) wshrpc.ProcMonProcess {
	cmdLine, _ := procinfo.GetCommandLine(proc.Pid)
	return wshrpc.ProcMonProcess{
		Pid:        proc.Pid,
		Ppid:       proc.Ppid,
		Name:       proc.Name,
		CreateTime: proc.CreateTime,
		CmdLine:    cmdLine,
		Depth:      depth,
	}
}
