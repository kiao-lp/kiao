// The delegated Git path binds one stored identity to one repository and host key.
// All remote command words are reconstructed here, on the worker.
package credentials

import (
	"context"
	"errors"
	"io"
	"net"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/ssh"
	"kiao/gitidentity"
)

const (
	GitRead  = "read"
	GitWrite = "write"
)

type GitOperation struct {
	Destination string
	Resource    string
	Method      string
}

var (
	sshUser   = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$`)
	sshHost   = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.-]*$`)
	scpRepo   = regexp.MustCompile(`^([^@/:]+@(?:\[[^\]]+\]|[^/:]+)):(.+)$`)
	errGitURL = errors.New("delegated Git requires an exact SSH repository with an explicit user, host and repository path")
)

func validRepository(resource string) bool {
	return len(resource) <= 2048 && resource != "" && resource != "/" && resource != "." && resource != ".." &&
		!strings.HasPrefix(resource, "-") && !strings.HasPrefix(resource, "../") && path.Clean(resource) == resource &&
		utf8.ValidString(resource) && strings.IndexFunc(resource, unicode.IsControl) < 0
}

// Git's sq_quote also escapes !. git-shell expects exactly this quoting for pack commands.
var gitUnquote = strings.NewReplacer("'\\''", "'", "'\\!'", "!")

// Preserve the SSH distinction between absolute and home-relative repository paths.
func repositoryURL(raw string) (*url.URL, string, error) {
	if m := scpRepo.FindStringSubmatch(raw); m != nil {
		u, err := gitDestination("ssh://" + m[1])
		if err != nil || !validRepository(m[2]) {
			return nil, "", errGitURL
		}
		return u, m[2], nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "ssh" || u.Opaque != "" || strings.ContainsAny(raw, "?#") || !validRepository(u.Path) {
		return nil, "", errGitURL
	}
	resource := u.Path
	if strings.HasPrefix(resource, "/~") {
		resource = resource[1:] // Git passes SSH home-relative URLs without the leading slash.
	}
	u.Path, u.RawPath = "", ""
	u, err = gitDestination(u.String())
	return u, resource, err
}

func gitDestination(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "ssh" || u.User == nil || !sshUser.MatchString(u.User.String()) ||
		u.Path != "" || strings.ContainsAny(raw, "%?#") || strings.HasSuffix(u.Host, ":") {
		return nil, errGitURL
	}
	host := strings.ToLower(u.Hostname())
	if !sshHost.MatchString(host) && net.ParseIP(host) == nil {
		return nil, errGitURL
	}
	port := u.Port()
	if port != "" {
		n, err := strconv.ParseUint(port, 10, 16)
		if err != nil || n == 0 || strconv.Itoa(int(n)) != port {
			return nil, errGitURL
		}
	}
	u.Host = host
	if strings.Contains(host, ":") {
		u.Host = "[" + host + "]"
	}
	if port != "" && port != "22" {
		u.Host = net.JoinHostPort(host, port)
	}
	return u, nil
}

// ParseGitCommand accepts only the SSH invocation made by native clone, fetch or push.
// Git negotiates the pack protocol with the service's default advertisement.
func ParseGitCommand(args []string) (GitOperation, error) {
	var op GitOperation
	var port string
	for len(args) > 2 {
		switch {
		case args[0] == "-o" && args[1] == "SendEnv=GIT_PROTOCOL":
		case args[0] == "-p" && port == "" && args[1] != "":
			port = ":" + args[1]
		default:
			return op, errors.New("unsupported Git SSH option")
		}
		args = args[2:]
	}
	if len(args) != 2 {
		return op, errors.New("expected a Git SSH destination and pack command")
	}
	authority := args[0]
	if user, host, ok := strings.Cut(authority, "@"); ok && strings.Contains(host, ":") && net.ParseIP(host) != nil {
		// Git removes the brackets around an IPv6 literal before invoking SSH.
		authority = user + "@[" + host + "]"
	}
	u, err := gitDestination("ssh://" + authority + port)
	if err != nil {
		return op, err
	}
	program, quoted, ok := strings.Cut(args[1], " ")
	if !ok || len(quoted) < 3 {
		return op, errGitURL
	}
	resource := gitUnquote.Replace(quoted[1 : len(quoted)-1])
	if !validRepository(resource) || gitidentity.QuoteWord(resource) != quoted {
		return op, errGitURL
	}
	op.Destination, op.Resource = u.String(), resource
	switch program {
	case "git-upload-pack":
		op.Method = GitRead
	case "git-receive-pack":
		op.Method = GitWrite
	default:
		return GitOperation{}, errors.New("unsupported Git SSH service")
	}
	return op, nil
}

type GitConnection struct {
	server         *url.URL
	path           string
	hostKey        ssh.PublicKey
	hostAlgorithms []string
	key            ssh.Signer
	program        string
}

func gitRepository(v Values) (*GitConnection, error) {
	server, resource, err := repositoryURL(v.URL)
	if err != nil {
		return nil, errors.New("Enter an exact repository address like ssh://git@example.com/team/repo.git or git@example.com:team/repo.git.")
	}
	hostKey, _, options, rest, err := ssh.ParseAuthorizedKey([]byte(v.HostKey))
	if err != nil || len(options) != 0 || len(rest) != 0 || strings.ContainsAny(v.HostKey, "\r\n") {
		return nil, errors.New("Paste one SSH server public key on a single line, starting with its key type (for example, ssh-ed25519). Omit the hostname.")
	}
	algorithms := []string{hostKey.Type()}
	if hostKey.Type() == ssh.KeyAlgoRSA {
		algorithms = []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256}
	} else if !slices.Contains(ssh.SupportedAlgorithms().HostKeys, hostKey.Type()) {
		return nil, errors.New("unsupported SSH server key type")
	}
	key, err := ssh.ParsePrivateKey([]byte(strings.TrimSpace(v.Secret) + "\n"))
	if err != nil {
		return nil, errors.New("delegated Git requires an unencrypted OpenSSH or PEM private key")
	}
	return &GitConnection{server: server, path: resource, hostKey: hostKey, hostAlgorithms: algorithms, key: key}, nil
}

func BindGit(v Values, op GitOperation) (*GitConnection, error) {
	c, err := gitRepository(v)
	if err != nil {
		return nil, err
	}
	if c.server.String() != op.Destination || c.path != op.Resource {
		return nil, errors.New("Git destination or repository differs from the credential")
	}
	switch {
	case op.Method == GitRead:
		c.program = "git-upload-pack"
	case op.Method == GitWrite && v.AllowGitPush:
		c.program = "git-receive-pack"
	default:
		return nil, errors.New("this credential does not grant the requested Git operation")
	}
	return c, nil
}

func (c *GitConnection) Run(ctx context.Context, stdin io.Reader, stdout io.Writer) error {
	port := c.server.Port()
	if port == "" {
		port = "22"
	}
	addr := net.JoinHostPort(c.server.Hostname(), port)
	const connectTimeout = 15 * time.Second
	socket, err := (&net.Dialer{Timeout: connectTimeout}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	defer socket.Close()
	interrupt := context.AfterFunc(ctx, func() { socket.Close() })
	defer interrupt()
	if err := socket.SetDeadline(time.Now().Add(connectTimeout)); err != nil {
		return err
	}
	config := &ssh.ClientConfig{
		User: c.server.User.Username(), Auth: []ssh.AuthMethod{ssh.PublicKeys(c.key)},
		HostKeyAlgorithms: c.hostAlgorithms, HostKeyCallback: ssh.FixedHostKey(c.hostKey),
	}
	conn, channels, requests, err := ssh.NewClientConn(socket, addr, config)
	if err != nil {
		return err
	}
	client := ssh.NewClient(conn, channels, requests)
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	defer session.Close()
	session.Stdin, session.Stdout = stdin, stdout
	if err := session.Start(c.program + " " + gitidentity.QuoteWord(c.path)); err != nil {
		return err
	}
	if err := socket.SetDeadline(time.Time{}); err != nil {
		return err
	}
	return session.Wait()
}
