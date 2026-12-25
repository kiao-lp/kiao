package boards

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestStartUsesScriptProfileAndSourceFromClaim(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			if r.Header.Get("X-Kiao-Container-Profiles") != "1" {
				t.Error("missing profile support in claim")
			}
			if r.Header.Get("X-Kiao-Script-Types") != "1" {
				t.Error("missing script type support in claim")
			}
			fmt.Fprint(w, `{"scriptType":"python","id":"script","type":"system-script","run":"run","script":"original","containerProfile":"report","timeoutSeconds":30}`)
			return
		}
		fmt.Fprint(w, `{"flowNodes":[{"id":"script","type":"system-script","run":"run","script":"edited","timeoutSeconds":30}]}`)
	}))
	defer upstream.Close()
	board, err := NewHybridflowStore(upstream.URL, "").Start("board", "script", "run")
	if err != nil {
		t.Fatal(err)
	}
	if n := board.FlowNode("script"); n.ScriptType != "python" || n.Script != "original" || n.ContainerProfile != "report" {
		t.Fatal("a subsequent edit downgraded the claimed execution")
	}
}
