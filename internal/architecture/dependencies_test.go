package architecture

import (
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

const modulePrefix = "github.com/zhimoe/mote-bench/"

// Every production package has an explicit dependency policy so accidental
// cross-layer coupling or orphaned packages are caught automatically.
var dependencies = map[string][]string{
	".": {
		"internal/desktop",
	},
	"internal/agent": {},
	"internal/audit": {},
	"internal/checkpoint": {
		"internal/agent",
	},
	"internal/desktop": {
		"internal/agent",
		"internal/audit",
		"internal/checkpoint",
		"internal/git",
		"internal/mote",
		"internal/moteconfig",
		"internal/process",
		"internal/scheduler",
		"internal/terminal",
		"internal/workspace",
	},
	"internal/git": {
		"internal/process",
	},
	"internal/mote":       {},
	"internal/moteconfig": {},
	"internal/process":    {},
	"internal/scheduler": {
		"internal/agent",
	},
	"internal/terminal":  {},
	"internal/testutil":  {},
	"internal/workspace": {},
}

func TestImportBoundaries(t *testing.T) {
	root := filepath.Join("..", "..")
	seen := map[string]bool{}
	importedBy := map[string]int{}
	fset := token.NewFileSet()

	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if path != root && slices.Contains([]string{".git", ".cache", "bin", "dist", "node_modules", "resources", "webapp", "vendor"}, d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		pkg := filepath.ToSlash(filepath.Dir(rel))
		seen[pkg] = true
		allowed, ok := dependencies[pkg]
		if !ok {
			t.Errorf("%s: production package %s has no dependency policy", rel, pkg)
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, imp := range file.Imports {
			name, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				return err
			}
			dep, local := strings.CutPrefix(name, modulePrefix)
			if local {
				importedBy[dep]++
				if !slices.Contains(allowed, dep) {
					t.Errorf("%s:%d: %s imports %s outside its dependency policy (allowed %v)", rel, fset.Position(imp.Pos()).Line, pkg, dep, allowed)
				}
			}
			if pkg != "internal/desktop" && pkg != "." && strings.HasPrefix(name, "github.com/egoist/mygo") {
				t.Errorf("%s:%d: leaf package %s must not import UI host framework %s", rel, fset.Position(imp.Pos()).Line, pkg, name)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for pkg, allowed := range dependencies {
		if !seen[pkg] {
			t.Errorf("stale package policy: %s", pkg)
		}
		for _, dep := range allowed {
			if !seen[dep] {
				t.Errorf("%s allows unknown package %s", pkg, dep)
			}
		}
		if pkg != "." && pkg != "internal/testutil" && importedBy[pkg] == 0 {
			t.Errorf("orphan production package with zero importers: %s", pkg)
		}
	}
}

func TestLayerPolicy(t *testing.T) {
	for pkg, deps := range dependencies {
		for _, dep := range deps {
			if dep == "internal/desktop" && pkg != "." {
				t.Errorf("%s must not depend on internal/desktop", pkg)
			}
		}
	}
}
