module kiao/worker

go 1.27.5

require (
	cel.dev/cel-go v0.33.4
	github.com/BurntSushi/toml v1.6.0
	github.com/antlr4-go/antlr/v4 v4.13.1
	github.com/creack/pty v1.1.24
	github.com/golang-jwt/jwt/v5 v5.3.1
	github.com/gorilla/websocket v1.5.3
	github.com/ledongthuc/pdf v0.0.0-20261125152515-e8918f005efa
	github.com/santhosh-tekuri/jsonschema/v6 v6.0.3
	golang.org/x/crypto v0.60.0
	golang.org/x/mod v0.42.0
	golang.org/x/sys v0.50.0
	gopkg.in/yaml.v3 v3.0.1
	kiao/credentialstore v0.0.0
	kiao/gitidentity v0.0.0
)

replace kiao/gitidentity => ../gitidentity

require (
	cel.dev/expr v0.25.1 // indirect
	go.yaml.in/yaml/v3 v3.0.4 // indirect
	golang.org/x/exp v0.0.0-20240823005443-9b4947da3948 // indirect
	golang.org/x/text v0.44.0 // indirect
	google.golang.org/genproto/googleapis/api v0.0.0-20240826202546-f6391c0de4c7 // indirect
	google.golang.org/genproto/googleapis/rpc v0.0.0-20240826202546-f6391c0de4c7 // indirect
	google.golang.org/protobuf v1.36.10 // indirect
)

replace kiao/credentialstore => ../credentialstore
