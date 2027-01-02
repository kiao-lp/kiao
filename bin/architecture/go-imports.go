// Inspect the build-selected source files, even if an illegal import would break compilation.
package main

import (
	"encoding/json"
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strconv"
)

type fact struct {
	File  string
	Line  int
	Kind  string
	Value string
}

// Worker services return []httpkit.Route. The application registers the patterns
// in a loop, so the registration call itself has no literal to inspect.
func workerRoutes(fn *ast.FuncDecl, emit func(*ast.BasicLit)) {
	if fn.Recv == nil || fn.Name.Name != "Routes" || fn.Body == nil {
		return
	}
	for n := range ast.Preorder(fn.Body) {
		table, ok := n.(*ast.CompositeLit)
		if !ok {
			continue
		}
		slice, ok := table.Type.(*ast.ArrayType)
		if !ok {
			continue
		}
		typ, ok := slice.Elt.(*ast.SelectorExpr)
		if !ok || typ.Sel.Name != "Route" {
			continue
		}
		if pkg, ok := typ.X.(*ast.Ident); !ok || pkg.Name != "httpkit" {
			continue
		}
		for _, entry := range table.Elts {
			row, ok := entry.(*ast.CompositeLit)
			if !ok {
				continue
			}
			fields := map[string]ast.Expr{}
			for _, field := range row.Elts {
				if kv, ok := field.(*ast.KeyValueExpr); ok {
					if key, ok := kv.Key.(*ast.Ident); ok {
						fields[key.Name] = kv.Value
					}
				}
			}
			pattern, _ := fields["Pattern"].(*ast.BasicLit)
			handler := fields["Handler"]
			name, _ := handler.(*ast.Ident)
			if pattern != nil && pattern.Kind == token.STRING && handler != nil && (name == nil || name.Name != "nil") {
				emit(pattern)
			}
		}
	}
}

func main() {
	var files []string
	if err := json.NewDecoder(os.Stdin).Decode(&files); err != nil {
		panic(err)
	}
	out := json.NewEncoder(os.Stdout)
	for _, file := range files {
		emit := func(line int, kind, value string) {
			if err := out.Encode(fact{file, line, kind, value}); err != nil {
				panic(err)
			}
		}
		ok, err := build.Default.MatchFile(filepath.Dir(file), filepath.Base(file))
		if err != nil {
			emit(0, "error", err.Error())
			continue
		}
		if !ok {
			emit(0, "excluded", "build constraints")
			continue
		}
		set := token.NewFileSet()
		f, err := parser.ParseFile(set, file, nil, parser.SkipObjectResolution)
		if err != nil {
			emit(0, "error", err.Error())
			continue
		}
		emit(0, "package", f.Name.Name)
		for _, spec := range f.Imports {
			target, _ := strconv.Unquote(spec.Path.Value)
			emit(set.PositionFor(spec.Pos(), false).Line, "import", target)
		}
		route := func(lit *ast.BasicLit) {
			pattern, _ := strconv.Unquote(lit.Value)
			emit(set.PositionFor(lit.Pos(), false).Line, "route", pattern)
		}
		ast.Inspect(f, func(n ast.Node) bool {
			if fn, ok := n.(*ast.FuncDecl); ok {
				workerRoutes(fn, route)
			}
			call, ok := n.(*ast.CallExpr)
			if !ok || len(call.Args) == 0 {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || (sel.Sel.Name != "HandleFunc" && sel.Sel.Name != "Handle") {
				return true
			}
			if lit, ok := call.Args[0].(*ast.BasicLit); ok && lit.Kind == token.STRING {
				route(lit)
			}
			return true
		})
	}
}
