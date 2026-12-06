package main

import (
	"fmt"
	"os/exec"
	"syscall"
	"unsafe"
)

func configureCommand(cmd *exec.Cmd) {
	const createNoWindow = 0x08000000
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}

func killCommand(cmd *exec.Cmd) {
	kill := exec.Command("taskkill.exe", "/PID", fmt.Sprint(cmd.Process.Pid), "/T", "/F")
	configureCommand(kill)
	_ = kill.Run()
	_ = cmd.Process.Kill()
}
func openBrowser(address string) error {
	target, err := syscall.UTF16PtrFromString(address)
	if err != nil {
		return err
	}
	open, _ := syscall.UTF16PtrFromString("open")
	shell := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	status, _, _ := shell.Call(0, uintptr(unsafe.Pointer(open)), uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if status <= 32 {
		return fmt.Errorf("Windows 无法启动默认浏览器 (ShellExecute %d)", status)
	}
	return nil
}
func showError(message string) {
	fmt.Println(message)
	text, _ := syscall.UTF16PtrFromString(message)
	title, _ := syscall.UTF16PtrFromString("PDF 工具箱")
	proc := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	_, _, _ = proc.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), 0x10)
}
