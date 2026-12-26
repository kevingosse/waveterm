// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

// Package winrecover undoes what a modal dialog leaves behind when its program is killed. A modal dialog disables
// the window it is attached to and enables it again when it closes. Some of Windows' own dialogs, such as the file
// name prompt of "Microsoft Print to PDF", attach themselves to whatever window is in front, also when that window
// belongs to another program. If the program that opened the dialog is then killed, the window stays disabled: it
// still draws, but ignores every click and key.
package winrecover

import (
	"fmt"
	"log"
	"os"
	"sync"

	"golang.org/x/sys/windows"
)

const GW_OWNER = 4

var user32 = windows.NewLazySystemDLL("user32.dll")
var procEnableWindow = user32.NewProc("EnableWindow")
var procIsWindowEnabled = user32.NewProc("IsWindowEnabled")
var procGetWindow = user32.NewProc("GetWindow")

var enumLock sync.Mutex
var enumResult []windows.HWND

// Go never frees a callback, so there is a single one, which makes its result shared.
var getEnumCallback = sync.OnceValue(func() uintptr {
	return windows.NewCallback(func(hwnd windows.HWND, _ uintptr) uintptr {
		enumResult = append(enumResult, hwnd)
		return 1
	})
})

func listTopLevelWindows() ([]windows.HWND, error) {
	enumLock.Lock()
	defer enumLock.Unlock()
	enumResult = nil
	err := windows.EnumWindows(getEnumCallback(), nil)
	return enumResult, err
}

func isEnabled(hwnd windows.HWND) bool {
	r, _, _ := procIsWindowEnabled.Call(uintptr(hwnd))
	return r != 0
}

func getOwner(hwnd windows.HWND) windows.HWND {
	r, _, _ := procGetWindow.Call(uintptr(hwnd), GW_OWNER)
	return windows.HWND(r)
}

func getWindowPid(hwnd windows.HWND) uint32 {
	var pid uint32
	windows.GetWindowThreadProcessId(hwnd, &pid)
	return pid
}

// The app's own hidden windows do not count: Windows attaches an invisible input method window to every window.
// Another program's window counts even while hidden, as it may be a dialog that is still loading.
func hasDialog(hwnd windows.HWND, appPid uint32) (bool, error) {
	topLevel, err := listTopLevelWindows()
	if err != nil {
		return false, fmt.Errorf("listing windows: %w", err)
	}
	for _, other := range topLevel {
		if getOwner(other) != hwnd {
			continue
		}
		if windows.IsWindowVisible(other) || getWindowPid(other) != appPid {
			return true, nil
		}
	}
	return false, nil
}

// RecoverDisabledWindow enables a window of the app that is disabled although no dialog is attached to it, and
// reports whether it did.
func RecoverDisabledWindow(hwndNum int64) (bool, error) {
	hwnd := windows.HWND(hwndNum)
	appPid := uint32(os.Getppid())
	if getWindowPid(hwnd) != appPid {
		return false, fmt.Errorf("window %d does not belong to the app", hwndNum)
	}
	if isEnabled(hwnd) {
		return false, nil
	}
	dialogOpen, err := hasDialog(hwnd, appPid)
	if err != nil || dialogOpen {
		return false, err
	}
	procEnableWindow.Call(uintptr(hwnd), 1)
	if !isEnabled(hwnd) {
		return false, fmt.Errorf("window %d could not be enabled", hwndNum)
	}
	log.Printf("window %d was disabled with no dialog open, enabled it again\n", hwndNum)
	return true, nil
}
