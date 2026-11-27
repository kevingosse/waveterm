// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

//go:build !windows

package procinfo

import "errors"

var errSysProcsUnsupported = errors.New("procinfo: process monitoring is only implemented on Windows")

func ReadSystemProcesses() (map[int32]*SysProc, error) {
	return nil, errSysProcsUnsupported
}

func GetCommandLine(pid int32) (string, error) {
	return "", errSysProcsUnsupported
}
