package main

import (
	"embed"
	"io/fs"
	"log"

	"github.com/zhimoe/mote-bench/internal/desktop"
)

// The tracked .gitignore keeps go test usable before the first frontend build.
//
//go:embed all:webapp/dist
var assets embed.FS

func main() { runDesktop(desktop.Options{}) }

func runDesktop(opts desktop.Options) {
	frontend, err := fs.Sub(assets, "webapp/dist/app")
	if err != nil {
		log.Fatal(err)
	}
	if _, err := fs.Stat(frontend, "index.html"); err != nil {
		log.Fatal("前端资源缺失，请先运行 npm ci --prefix webapp 和 npm run build --prefix webapp")
	}
	desktop.Run(frontend, opts)
}
