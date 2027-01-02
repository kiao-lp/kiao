package httpbroker

import (
	"encoding/json"
	"errors"
	"io"
)

func RunCLI(r *Registry, args []string, out io.Writer) error {
	usage := errors.New("usage: worker http-broker import LOCAL_REPOSITORY COMMIT | approve|revoke INTEGRATION COMMIT CONTRACT_SHA256 MANIFEST_SHA256 | resolve INTEGRATION COMMIT CONTRACT_SHA256 MANIFEST_SHA256 OPERATION_ID")
	if len(args) == 0 {
		return usage
	}
	var result any
	var err error
	switch args[0] {
	case "import":
		if len(args) != 3 {
			return usage
		}
		result, err = r.Import(args[1], args[2])
	case "approve", "revoke", "resolve":
		count := 5
		if args[0] == "resolve" {
			count++
		}
		if len(args) != count {
			return usage
		}
		rev := Revision{args[1], args[2], args[3], args[4]}
		switch args[0] {
		case "approve":
			result, err = r.Approve(rev)
		case "revoke":
			result, err = r.Revoke(rev)
		case "resolve":
			var op *Operation
			op, err = r.Resolve(rev, args[5])
			if err == nil {
				result = map[string]any{"revision": rev, "operationId": op.ID, "method": op.Method, "path": op.Path, "policy": op.Policy}
			}
		}
	default:
		return usage
	}
	if err != nil {
		return err
	}
	return json.NewEncoder(out).Encode(result)
}
