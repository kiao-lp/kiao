package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"kiao/hybridflow-store/core/entities"
)

// The flow nodes. Everything here is a statement about one row or about a named set of rows: nothing
// reads a board to write a flow node.

// storedFields reads a flow node, its task, tags and stored connections in one row.
//
// The **task is a LEFT JOIN** and not an inner one, because two of the four kinds have none: a
// Shutdown and a Scheduler come back with every one of `k`'s columns NULL, and that is how the
// reader below knows there is no task rather than an empty one. `k.flow_node_id` leads the block so
// the answer to "is this a task at all?" is the first thing scanned and not inferred from a
// coalesced value that an empty task would give too.
//
// The tags stay a correlated subquery rather than a second join with a GROUP BY, so that one flow node
// and a whole board are read by the same SQL — a GROUP BY over every column of both tables is a
// great deal of work to say "and its tags".
const storedFields = `t.id, t.board_id, t.title, t.type, coalesce(t.note, ''), coalesce(t.value::text, '{}'), coalesce(t.value_type, ''), coalesce(t.ui_schema::text, ''), t.input_type, t.output_type, coalesce(t.output::text, ''),
	t.role_id, t.role_kind, t.role_people, t.role_description,
	t.status, t.repeatable, t.execution_chat, coalesce(t.scheduled_at, ''), coalesce(t.duration, ''),
	t.call_options, t.harness_usage, t.delete_workflow_folder, t.kiao_ready_enabled, coalesce(t.kiao_ready_runner, ''),
	t.script, t.timeout_seconds, t.script_environment, t.container_profile, t.working_folder, t.script_type, t.card_tests,
	t.limiter_max_passes, t.limiter_remaining_passes, t.spot_x, t.spot_y, t.size_w, t.size_h,
	coalesce(t.run_id, ''), t.claimed_at, t.completion,
	coalesce(t.workflow_id::text, ''),
	t.created_at, t.updated_at, t.revision, t.archived,
	k.flow_node_id, k.body, coalesce(k.assignee, ''), coalesce(k.multi_part_template, false), k.criteria, k.complexity,
	coalesce(k.agent, ''), coalesce(k.harness, ''), coalesce(k.profile_id, ''), coalesce(k.model, ''), coalesce(k.effort, ''),
	coalesce(k.permission, ''), coalesce(k.folder, ''), coalesce(k.runner, ''), k.settings_extra,
	coalesce(chats.primary_id, ''), chats.secondary_ids, k.on_success_mode, k.on_success_compact,
	(SELECT coalesce(array_agg(g.tag ORDER BY g.ordinal), '{}')
	   FROM flow_node_tag g WHERE g.flow_node_id = t.id),
	(SELECT coalesce(array_agg(s.successor_id::text ORDER BY s.ordinal), '{}')
	   FROM flow_node_successor s WHERE s.flow_node_id = t.id),
	(SELECT jsonb_object_agg(s.successor_id, s.label)
	   FROM flow_node_successor s WHERE s.flow_node_id = t.id AND s.label IS NOT NULL),
	(SELECT coalesce(jsonb_agg(jsonb_build_object('condition', r.condition, 'flowNode', r.successor_id)
	   ORDER BY r.ordinal), '[]') FROM flow_node_route r WHERE r.flow_node_id = t.id)`

// Read target state in the same snapshot as a single node. Board snapshots
// already include every target and are projected together by the caller.
const storedFlowNodeColumns = storedFields + `, '{}'::text[]`
const flowNodeColumns = storedFields + `, ARRAY(
	SELECT s.successor_id::text FROM flow_node_successor s
	JOIN flow_node target ON target.id = s.successor_id
	WHERE s.flow_node_id = t.id AND NOT t.archived AND target.archived)`

// criterionJSON is one success criterion as the task row holds it: the pair the editor added,
// under the keys the wire uses.
type criterionJSON struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// encodeCriteria writes the criteria a task holds. An empty list is `[]` and not null, so a
// task with nothing to measure against reads back as one.
func encodeCriteria(criteria []entities.SuccessCriterion) ([]byte, error) {
	out := make([]criterionJSON, 0, len(criteria))
	for _, criterion := range criteria {
		out = append(out, criterionJSON{ID: criterion.ID, Text: criterion.Text})
	}
	return jsonBytes(out)
}

// decodeCriteria reads the criteria a task row holds, forgivingly: anything unreadable is no
// criteria rather than a flow node that will not open.
func decodeCriteria(raw []byte) []entities.SuccessCriterion {
	var held []criterionJSON
	decodeInto(raw, &held)
	said := make([]entities.SuccessCriterion, 0, len(held))
	for _, criterion := range held {
		said = append(said, entities.SuccessCriterion{ID: criterion.ID, Text: criterion.Text})
	}
	return entities.ReadSuccessCriteria(said)
}

const flowNodeFrom = ` FROM flow_node t LEFT JOIN task k ON k.flow_node_id = t.id
	LEFT JOIN LATERAL (SELECT ` + conversationColumns + ` FROM task_conversation WHERE flow_node_id = k.flow_node_id) chats ON true`

func scanFlowNode(row pgx.Row) (*entities.FlowNode, error) {
	var (
		flowNode   entities.FlowNode
		task       entities.Task
		taskID     *string
		body       *string
		criteria   []byte
		complexity *int
		extra      []byte
		mode       *string
		compact    *bool
		spotX      *int
		spotY      *int
		sizeW      *int
		sizeH      *int
		claimedAt  *time.Time
		tags       []string
		nexts      []string
		archived   []string
	)
	err := row.Scan(&flowNode.ID, &flowNode.BoardID, &flowNode.Title, &flowNode.Type, &flowNode.Note, &flowNode.Value, &flowNode.ValueType, &flowNode.UISchema, &flowNode.InputType, &flowNode.OutputType, &flowNode.Output,
		&flowNode.RoleID, &flowNode.RoleKind, &flowNode.People, &flowNode.Description,
		&flowNode.Status, &flowNode.Repeatable, &flowNode.ExecutionChat, &flowNode.ScheduledAt, &flowNode.Duration,
		&flowNode.Call, &flowNode.HarnessUsage, &flowNode.DeleteWorkflowFolder, &flowNode.Enabled, &flowNode.NodeRunner,
		&flowNode.Script, &flowNode.TimeoutSeconds, &flowNode.Environment, &flowNode.ContainerProfile, &flowNode.WorkingFolder, &flowNode.ScriptType, &flowNode.Tests,
		&flowNode.MaxPasses, &flowNode.RemainingPasses, &spotX, &spotY, &sizeW, &sizeH,
		&flowNode.RunID, &claimedAt, &flowNode.Completion,
		&flowNode.WorkflowID,
		&flowNode.CreatedAt, &flowNode.UpdatedAt, &flowNode.Revision, &flowNode.Archived,
		&taskID, &body, &task.Assignee, &task.MultiPartTemplate, &criteria, &complexity,
		&task.Settings.Agent, &task.Settings.Harness, &task.Settings.ProfileID, &task.Settings.Model, &task.Settings.Effort,
		&task.Settings.Permission, &task.Settings.Folder, &task.Settings.Runner, &extra,
		&task.Conversations.Primary, &task.Conversations.Secondary, &mode, &compact, &tags, &nexts, &flowNode.BranchLabels, &flowNode.Routes, &archived)
	if err != nil {
		return nil, err
	}
	if taskID != nil {
		task.Body = stringOr(body)
		task.Criteria = decodeCriteria(criteria)
		task.Complexity = entities.ReadComplexity(complexity)
		task.Settings.Extra = jsonMap(extra)
		task.Transition = entities.Transition{
			Mode: entities.TransitionMode(stringOr(mode)), Compact: compact != nil && *compact,
		}
		flowNode.Task = &task
	}
	if spotX != nil && spotY != nil {
		flowNode.Spot = &entities.Spot{X: *spotX, Y: *spotY}
	}
	if sizeW != nil {
		flowNode.Size = &entities.Size{W: *sizeW}
		if sizeH != nil {
			flowNode.Size.H = *sizeH
		}
	}
	if claimedAt != nil {
		flowNode.ClaimedAt = *claimedAt
	}
	flowNode.Tags = tags
	if flowNode.Type.UsesSuccessorList() {
		flowNode.Nexts = nexts
	} else if len(nexts) > 0 {
		flowNode.Next = nexts[0]
		// Keep malformed legacy branches visible to chain validation.
		flowNode.Nexts = nexts[1:]
	}
	if len(archived) > 0 {
		hidden := make(map[string]bool, len(archived))
		for _, id := range archived {
			hidden[id] = true
		}
		flowNode = flowNode.WithoutTargets(hidden)
	}
	return &flowNode, nil
}

func stringOr(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func (s *BoardStore) CreateFlowNodes(ctx context.Context, flowNodes []*entities.FlowNode, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		return insertFlowNodes(ctx, tx, flowNodes)
	})
}

func insertFlowNodes(ctx context.Context, tx pgx.Tx, flowNodes []*entities.FlowNode) error {
	// A pasted chain names a flow node of its own batch, which is not there yet when the flow node naming
	// it goes in. The chain's foreign key is declared DEFERRABLE for exactly this, and this is
	// the one place that asks for the deferral: the batch is checked when it commits, as a
	// whole, so a paste does not depend on the order its flow nodes happen to arrive in.
	if _, err := tx.Exec(ctx, `SET CONSTRAINTS ALL DEFERRED`); err != nil {
		return translate(err, "the flow nodes")
	}
	for _, flowNode := range flowNodes {
		var spotX, spotY *int
		if flowNode.Spot != nil {
			spotX, spotY = &flowNode.Spot.X, &flowNode.Spot.Y
		}
		var sizeW, sizeH *int
		if flowNode.Size != nil {
			sizeW = &flowNode.Size.W
			if flowNode.Size.H > 0 {
				sizeH = &flowNode.Size.H
			}
		}
		valueJSON := flowNode.Value
		if valueJSON == "" {
			valueJSON = "{}"
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO flow_node (id, board_id, title, type, note, value, value_type, status, scheduled_at,
				spot_x, spot_y, size_w, size_h, workflow_id,
				created_at, updated_at, revision, duration, archived, output_type,
				limiter_max_passes, limiter_remaining_passes, role_id, role_kind, role_people, role_description, output,
				script, timeout_seconds, ui_schema, script_environment, container_profile, working_folder, script_type, harness_usage, delete_workflow_folder, input_type, kiao_ready_enabled, kiao_ready_runner, call_options, repeatable, card_tests)
			VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, nullif($9, ''), $10, $11, $12, $13,
                    nullif($14, '')::uuid, $15, $16, $17, nullif($18, ''), $19, $20,
                    $21, $22, $23, $24, coalesce($25::text[], '{}'), $26, nullif($27, '')::jsonb,
                    $28, $29, nullif($30, '')::jsonb, coalesce($31::jsonb, '{}'), $32, $33, $34, $35, $36, $37, $38, nullif($39, ''), $40, $41, coalesce($42::jsonb, '[]'))`,
			flowNode.ID, flowNode.BoardID, flowNode.Title, string(flowNode.Type), flowNode.Note, valueJSON, flowNode.ValueType,
			string(flowNode.Status), flowNode.ScheduledAt, spotX, spotY, sizeW, sizeH,
			flowNode.WorkflowID,
			flowNode.CreatedAt, flowNode.UpdatedAt, flowNode.Revision, flowNode.Duration, flowNode.Archived, flowNode.OutputType,
			flowNode.MaxPasses, flowNode.RemainingPasses, flowNode.RoleID, flowNode.RoleKind, flowNode.People, flowNode.Description, flowNode.Output,
			flowNode.Script, flowNode.TimeoutSeconds, flowNode.UISchema, flowNode.Environment, flowNode.ContainerProfile, flowNode.WorkingFolder, flowNode.ScriptType, flowNode.HarnessUsage, flowNode.DeleteWorkflowFolder, flowNode.InputType, flowNode.Enabled, flowNode.NodeRunner, flowNode.Call, flowNode.Repeatable, flowNode.Tests)
		if err != nil {
			return translate(err, fmt.Sprintf("flow node %q", flowNode.Title))
		}
		if err := writeTask(ctx, tx, flowNode); err != nil {
			return err
		}
		if err := writeTags(ctx, tx, flowNode.ID, flowNode.Tags); err != nil {
			return err
		}
		if err := writeSuccessors(ctx, tx, flowNode.ID, flowNode.Successors()); err != nil {
			return err
		}
		if len(flowNode.BranchLabels) > 0 {
			if err := writeBranchLabels(ctx, tx, flowNode.ID, flowNode.BranchLabels); err != nil {
				return err
			}
		}
		if len(flowNode.Routes) > 0 {
			if err := writeRoutes(ctx, tx, flowNode.ID, flowNode.Routes); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *BoardStore) StoredFlowNode(ctx context.Context, id string) (*entities.FlowNode, error) {
	return readFlowNode(ctx, s.pool, id, storedFlowNodeColumns)
}

func (s *BoardStore) FindFlowNode(ctx context.Context, id string) (*entities.FlowNode, error) {
	return readFlowNode(ctx, s.pool, id, flowNodeColumns)
}

func (s *BoardStore) FlowNodeAuditLog(ctx context.Context, id string) (string, error) {
	var nodeID pgtype.UUID
	if err := nodeID.Scan(id); err != nil || !nodeID.Valid {
		return "", entities.NotFoundf("flow node %s", id)
	}
	var log string
	err := s.pool.QueryRow(ctx, `SELECT audit_log FROM flow_node WHERE id = $1`, nodeID).Scan(&log)
	return log, translate(err, fmt.Sprintf("flow node %s", id))
}

func (s *BoardStore) ListFlowNodes(ctx context.Context, boardID string) ([]entities.FlowNode, error) {
	return listFlowNodes(ctx, s.pool, boardID)
}

func listFlowNodes(ctx context.Context, db boardQuerier, boardID string) ([]entities.FlowNode, error) {
	// By id: a board is a set of flow nodes, and the editor lays them out by their spots. The id is
	// what makes the order total and stable.
	rows, err := db.Query(ctx, `SELECT `+storedFlowNodeColumns+flowNodeFrom+`
		WHERE t.board_id::text = $1
		ORDER BY t.id`, boardID)
	if err != nil {
		return nil, translate(err, "the flow nodes")
	}
	defer rows.Close()
	out := []entities.FlowNode{}
	for rows.Next() {
		flowNode, err := scanFlowNode(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *flowNode)
	}
	return out, rows.Err()
}

// flowNodeAssignments is the flow node's own half of the patch as SQL. The tags and the task are not in
// it — they are rows of other tables — so they are written separately, inside the same transaction.
func flowNodeAssignments(patch entities.FlowNodePatch) *assignments {
	set := newAssignments()
	if patch.Title != nil {
		set.add("title", *patch.Title)
	}
	if patch.Note != nil {
		set.add("note", *patch.Note)
	}
	if patch.Value != nil {
		valueJSON := *patch.Value
		if valueJSON == "" {
			valueJSON = "{}"
		}
		set.addExpr("value = %s::jsonb", valueJSON)
	}
	if patch.UISchema != nil {
		set.addExpr("ui_schema = nullif(%s, '')::jsonb", *patch.UISchema)
	}
	if patch.ValueType != nil {
		set.add("value_type", *patch.ValueType)
	}
	if patch.RoleID != nil {
		set.add("role_id", *patch.RoleID)
	}
	if patch.RoleKind != nil {
		set.add("role_kind", *patch.RoleKind)
	}
	if patch.People != nil {
		set.addExpr("role_people = coalesce(%s::text[], '{}')", *patch.People)
	}
	if patch.Description != nil {
		set.add("role_description", *patch.Description)
	}
	if patch.ClearOutput {
		set.raw("output = NULL")
	}
	if patch.InputType != nil {
		set.add("input_type", *patch.InputType)
	}
	if patch.OutputType != nil {
		set.add("output_type", *patch.OutputType)
	}
	if patch.Output != nil {
		set.addExpr("output = %s::jsonb", *patch.Output)
	}
	if patch.Type != nil {
		set.add("type", string(*patch.Type))
	}
	if patch.Status != nil {
		set.add("status", string(*patch.Status))
	}
	if patch.Repeatable != nil {
		set.add("repeatable", *patch.Repeatable)
	}
	if patch.RecordCompletion {
		set.raw("completion = nextval('flow_node_completion')")
	}
	if patch.ExecutionChat != nil {
		set.add("execution_chat", *patch.ExecutionChat)
	}
	if patch.Archived != nil {
		set.add("archived", *patch.Archived)
	}
	if patch.ScheduledAt != nil {
		set.addExpr("scheduled_at = nullif(%s, '')", *patch.ScheduledAt)
	}
	if patch.Duration != nil {
		set.addExpr("duration = nullif(%s, '')", *patch.Duration)
	}
	if patch.Call != nil {
		set.add("call_options", *patch.Call)
	} else if patch.Type != nil && *patch.Type != entities.FlowNodeCall {
		set.raw("call_options = NULL")
	}
	if patch.HarnessUsage != nil {
		set.add("harness_usage", *patch.HarnessUsage)
	} else if patch.Type != nil && *patch.Type != entities.FlowNodeHarnessUsage {
		set.raw("harness_usage = NULL")
	}
	if patch.Enabled != nil {
		set.add("kiao_ready_enabled", *patch.Enabled)
	} else if patch.Type != nil && *patch.Type != entities.FlowNodeKiaoReady {
		set.raw("kiao_ready_enabled = false")
	}
	if patch.NodeRunner != nil {
		set.addExpr("kiao_ready_runner = nullif(%s, '')", *patch.NodeRunner)
	} else if patch.Type != nil && !patch.Type.HasNodeRunner() {
		set.raw("kiao_ready_runner = NULL")
	}
	if patch.DeleteWorkflowFolder != nil {
		set.add("delete_workflow_folder", *patch.DeleteWorkflowFolder)
	} else if patch.Type != nil && *patch.Type != entities.FlowNodeEnd {
		set.raw("delete_workflow_folder = false")
	}
	if patch.ScriptType != nil {
		set.add("script_type", *patch.ScriptType)
	}
	if patch.Script != nil {
		set.add("script", *patch.Script)
	}
	if patch.TimeoutSeconds != nil {
		set.add("timeout_seconds", *patch.TimeoutSeconds)
	}
	if patch.ContainerProfile != nil {
		set.add("container_profile", *patch.ContainerProfile)
	}
	if patch.Tests != nil {
		set.addExpr("card_tests = coalesce(%s::jsonb, '[]')", *patch.Tests)
	}
	if patch.WorkingFolder != nil {
		set.add("working_folder", *patch.WorkingFolder)
	}
	if patch.Environment != nil {
		set.add("script_environment", patch.Environment)
	}
	if patch.MaxPasses != nil {
		set.add("limiter_max_passes", *patch.MaxPasses)
	}
	if patch.RemainingPasses != nil {
		set.add("limiter_remaining_passes", *patch.RemainingPasses)
	}
	if patch.WorkflowID != nil {
		set.addExpr("workflow_id = nullif(%s, '')::uuid", *patch.WorkflowID)
	}
	if patch.Spot != nil {
		set.add("spot_x", patch.Spot.X)
		set.add("spot_y", patch.Spot.Y)
	}
	if patch.ClearSpot {
		set.raw("spot_x = NULL, spot_y = NULL")
	}
	if patch.Size != nil {
		set.add("size_w", patch.Size.W)
		if patch.Size.H > 0 {
			set.add("size_h", patch.Size.H)
		} else {
			set.raw("size_h = NULL")
		}
	}
	return set
}

// taskAssignments is the task's half of the same patch. The service has already dropped these for a
// flow node that is not one, so anything here is going onto a row that exists or is about to.
func taskAssignments(patch entities.FlowNodePatch) (*assignments, error) {
	set := newAssignments()
	if patch.Body != nil {
		set.add("body", *patch.Body)
	}
	if patch.Assignee != nil {
		set.add("assignee", *patch.Assignee)
	}
	if patch.MultiPartTemplate != nil {
		set.add("multi_part_template", *patch.MultiPartTemplate)
	}
	if patch.Criteria != nil {
		encoded, err := encodeCriteria(*patch.Criteria)
		if err != nil {
			return nil, err
		}
		set.add("criteria", encoded)
	}
	if patch.Complexity != nil {
		// Read again at the write: anything outside the suite is no complexity at all, which
		// takes it off rather than refusing the patch.
		var complexity any
		if read := entities.ReadComplexity(patch.Complexity); read != nil {
			complexity = *read
		}
		set.add("complexity", complexity)
	}
	if patch.ClearComplexity {
		set.raw("complexity = NULL")
	}
	if patch.Settings != nil {
		extra, err := jsonBytes(patch.Settings.Extra)
		if err != nil {
			return nil, err
		}
		set.addExpr("agent = nullif(%s, '')", patch.Settings.Agent)
		set.addExpr("harness = nullif(%s, '')", patch.Settings.Harness)
		set.addExpr("profile_id = nullif(%s, '')", patch.Settings.ProfileID)
		set.addExpr("model = nullif(%s, '')", patch.Settings.Model)
		set.addExpr("effort = nullif(%s, '')", patch.Settings.Effort)
		set.addExpr("permission = nullif(%s, '')", patch.Settings.Permission)
		set.addExpr("folder = nullif(%s, '')", patch.Settings.Folder)
		set.addExpr("runner = nullif(%s, '')", patch.Settings.Runner)
		set.add("settings_extra", extra)
	}
	if patch.Transition != nil {
		set.add("on_success_mode", string(patch.Transition.Mode))
		set.add("on_success_compact", patch.Transition.Compact)
	}
	return set, nil
}

// PatchFlowNode writes a flow node and its task as one change.
//
// The conditional update checks the revision on flow_node. Task, tag and connection changes
// share the transaction and advance that revision so watchers receive one change event.
func (s *BoardStore) PatchFlowNode(ctx context.Context, id string, patch entities.FlowNodePatch, expected *int64, actor string) (*entities.FlowNode, error) {
	set := flowNodeAssignments(patch)
	task, err := taskAssignments(patch)
	if err != nil {
		return nil, err
	}
	if set.empty() && task.empty() && !patch.ChangesConversations() && patch.Tags == nil && patch.Nexts == nil && patch.Next == nil && patch.Routes == nil && patch.BranchLabels == nil {
		return nil, entities.Invalidf("the patch changes nothing")
	}
	if set.empty() {
		// The tags, the branches or the task alone: the flow node itself still has to be stamped, or
		// nothing tells a client it changed — none of those tables has a revision of its own.
		set.raw("title = title")
	}
	var flowNode *entities.FlowNode
	err = inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		if patch.Tags != nil {
			if err := writeTags(ctx, tx, id, *patch.Tags); err != nil {
				return err
			}
		}
		// **The flow node's own row first.** It is the conditional write, so a flow node that has gone or has
		// moved under the caller is answered as what it is — a 404 or a 409 — rather than as a
		// foreign key refusing a task for a flow node that is not there.
		if err := s.stampFlowNodeIn(ctx, tx, id, set, expected); err != nil {
			return err
		}
		if patch.Next != nil || patch.Nexts != nil {
			changed, err := readFlowNode(ctx, tx, id, storedFlowNodeColumns)
			if err != nil {
				return err
			}
			nexts := changed.Successors()
			if changed.Type.UsesSuccessorList() && patch.Nexts != nil {
				nexts = *patch.Nexts
			} else if !changed.Type.UsesSuccessorList() && patch.Next != nil {
				nexts = nil
				if *patch.Next != "" {
					nexts = []string{*patch.Next}
				}
			} else if patch.Type != nil {
				nexts = nil
			}
			if err := writeSuccessors(ctx, tx, id, nexts); err != nil {
				return err
			}
		}
		if patch.BranchLabels != nil {
			if err := writeBranchLabels(ctx, tx, id, patch.BranchLabels); err != nil {
				return err
			}
		}
		if patch.Routes != nil {
			if err := writeRoutes(ctx, tx, id, *patch.Routes); err != nil {
				return err
			}
		}
		// Then the type's consequence: a flow node that has just become an AI or a Human one is given an
		// empty task for the assignments below to land on, and one that has just become a Shutdown
		// or a Scheduler gives its task up in the same transaction.
		if patch.Type != nil {
			if err := retypeTask(ctx, tx, id, *patch.Type); err != nil {
				return err
			}
		}
		if !task.empty() {
			sql, args := task.update("task", "flow_node_id::text = ", id, nil)
			if _, err := tx.Exec(ctx, sql, args...); err != nil {
				return translate(err, fmt.Sprintf("the task of flow node %s", id))
			}
		}
		if patch.ChangesConversations() {
			if _, err := taskLinks.edit(ctx, tx, id, patch.ConversationID, patch.Conversation); err != nil {
				return err
			}
		}
		found, err := readFlowNode(ctx, tx, id, flowNodeColumns)
		flowNode = found
		return err
	})
	return flowNode, err
}

// retypeTask keeps the task row in step with the flow node's kind: one exists for an AI or a Human flow node
// and none for the other two. `ON CONFLICT DO NOTHING` because a flow node retyped between the two kinds
// of task keeps the task it had — the description and the folder are still the same work — while a
// flow node coming back from Shutdown gets a fresh, empty one.
func retypeTask(ctx context.Context, tx pgx.Tx, id string, flowNodeType entities.FlowNodeType) error {
	statement := `DELETE FROM task WHERE flow_node_id::text = $1`
	if flowNodeType.IsTask() {
		statement = `INSERT INTO task (flow_node_id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`
	}
	if _, err := tx.Exec(ctx, statement, id); err != nil {
		return translate(err, fmt.Sprintf("the task of flow node %s", id))
	}
	return nil
}

// writeTask files the task of a flow node that has one, and nothing at all for a flow node that has not.
func writeTask(ctx context.Context, tx pgx.Tx, flowNode *entities.FlowNode) error {
	if flowNode.Task == nil {
		return nil
	}
	extra, err := jsonBytes(flowNode.Task.Settings.Extra)
	if err != nil {
		return err
	}
	criteria, err := encodeCriteria(flowNode.Task.Criteria)
	if err != nil {
		return err
	}
	var complexity any
	if read := entities.ReadComplexity(flowNode.Task.Complexity); read != nil {
		complexity = *read
	}
	settings := flowNode.Task.Settings
	_, err = tx.Exec(ctx, `
		INSERT INTO task (flow_node_id, body, criteria, complexity, agent, model, effort,
			permission, folder, runner, settings_extra, on_success_mode, on_success_compact, harness, profile_id, multi_part_template, assignee)
		VALUES ($1, $2, $3, $4, nullif($5, ''), nullif($6, ''), nullif($7, ''), nullif($8, ''),
			nullif($9, ''), nullif($10, ''), $11, $12, $13, nullif($14, ''), nullif($15, ''), $16, $17)`,
		flowNode.ID, flowNode.Task.Body, criteria, complexity,
		settings.Agent, settings.Model, settings.Effort, settings.Permission, settings.Folder,
		settings.Runner,
		extra,
		string(flowNode.Task.Transition.Mode), flowNode.Task.Transition.Compact, settings.Harness, settings.ProfileID,
		flowNode.Task.MultiPartTemplate, flowNode.Task.Assignee)
	if err != nil {
		return translate(err, fmt.Sprintf("the task of flow node %q", flowNode.Title))
	}
	return taskLinks.insert(ctx, tx, flowNode.ID, flowNode.Task.Conversations)
}

// stampFlowNodeIn writes the flow node's own row, conditionally where a revision was given.
func (s *BoardStore) stampFlowNodeIn(ctx context.Context, tx pgx.Tx, id string, set *assignments, expected *int64) error {
	sql, args := set.update("flow_node", "id::text = ", id, expected)
	// **The row count is the answer.** A revision-checked update either matches its row or matches
	// nothing, and nothing is what a stale caller gets — asked about below, so that "it has moved"
	// and "it is gone" come back as the two different things they are.
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return translate(err, fmt.Sprintf("flow node %s", id))
	}
	if tag.RowsAffected() == 0 {
		return whyNoRows(ctx, s.pool, "flow_node", "id::text = ", id, expected)
	}
	return nil
}

type flowNodeReader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func readFlowNode(ctx context.Context, db flowNodeReader, id, columns string) (*entities.FlowNode, error) {
	flowNode, err := scanFlowNode(db.QueryRow(ctx, `SELECT `+columns+flowNodeFrom+` WHERE t.id::text = $1`, id))
	if err != nil {
		return nil, translate(err, fmt.Sprintf("flow node %s", id))
	}
	return flowNode, nil
}

func (s *BoardStore) DeleteFlowNodes(ctx context.Context, ids []string, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE flow_node SET value_type = '' WHERE value_type = ANY($1)`, ids); err != nil {
			return translate(err, "the flow nodes")
		}
		tag, err := tx.Exec(ctx, `DELETE FROM flow_node WHERE id::text = ANY($1)`, ids)
		if err != nil {
			return translate(err, "the flow nodes")
		}
		if tag.RowsAffected() == 0 {
			return entities.NotFoundf("none of those flow nodes")
		}
		return nil
	})
}

// ── the claim ─────────────────────────────────────────────────────────────────

// ClaimFlowNode locks the flow node while checking ownership and detaching a completed AI flow node's chat.
func (s *BoardStore) ClaimFlowNode(ctx context.Context, id, runID string, status entities.FlowNodeStatus, actor string, options entities.ClaimOptions) (*entities.FlowNode, error) {
	var flowNode *entities.FlowNode
	err := inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		var locked entities.FlowNode
		var boardID, heldBy string
		if err := tx.QueryRow(ctx, `SELECT board_id, type, status, coalesce(run_id, ''), completion, repeatable, execution_chat, container_profile, working_folder, script_type, kiao_ready_enabled, coalesce(kiao_ready_runner, '')
			FROM flow_node WHERE id::text = $1 AND NOT archived FOR UPDATE`, id).Scan(&boardID, &locked.Type, &locked.Status, &heldBy, &locked.Completion, &locked.Repeatable, &locked.ExecutionChat,
			&locked.ContainerProfile, &locked.WorkingFolder, &locked.ScriptType, &locked.Enabled, &locked.NodeRunner); err != nil {
			return translate(err, fmt.Sprintf("flow node %s", id))
		}
		kind := locked.Type
		if options.BoardID != "" && options.BoardID != boardID {
			return entities.NotFoundf("flow node %s on this board", id)
		}
		if kind == entities.FlowNodeLimiter {
			return entities.Invalidf("a limiter is played through its pass operation")
		}
		if heldBy != "" && heldBy != runID {
			return fmt.Errorf("%w: run %s has it", entities.ErrFlowNodeHeld, heldBy)
		}
		// Task edits take the flow-node lock too. Read the assignment after acquiring it.
		if kind == entities.FlowNodeAI {
			locked.Task = &entities.Task{}
			if err := tx.QueryRow(ctx, `SELECT coalesce(runner, '') FROM task WHERE flow_node_id = $1`, id).Scan(&locked.Task.Settings.Runner); err != nil {
				return translate(err, "the task runner")
			}
		}
		if err := options.CheckExecution(&locked); err != nil {
			return err
		}
		arriving := options.AfterPredecessor
		var resumeChat string
		if options.ResumeFailedChat != "" {
			// Read membership and the execution conversation under the claim lock.
			if err := tx.QueryRow(ctx, `SELECT coalesce(max(conversation_id), '') FROM task_conversation
				WHERE flow_node_id = $1::uuid AND
				CASE WHEN $2 THEN conversation_id = $3 AND NOT is_primary ELSE is_primary END`,
				id, locked.Repeatable, locked.ExecutionChat).Scan(&resumeChat); err != nil {
				return err
			}
		}
		if err := options.CheckStatus(kind, locked.Status, heldBy == runID, resumeChat); err != nil {
			return err
		}
		if kind == entities.FlowNodeParallelGateway && heldBy != runID {
			replaying := locked.Completed() && arriving
			var waiting bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (
				SELECT 1 FROM live_flow_node_successor link JOIN flow_node input ON input.id = link.flow_node_id
				WHERE link.successor_id = $1::uuid
				  AND (NOT (input.status = 'done' OR (input.repeatable AND input.status = 'ready' AND input.completion > 0))
				    OR ($2 AND input.completion <= $3))
			)`, id, replaying, locked.Completion).Scan(&waiting); err != nil {
				return err
			}
			if waiting {
				return entities.ErrParallelGatewayWaiting
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE flow_node
			SET run_id = $2, claimed_at = coalesce(claimed_at, now()),
			    output = CASE WHEN run_id = $2 THEN output ELSE NULL END, status = $3,
			    execution_chat = CASE WHEN run_id = $2 OR $4 THEN execution_chat ELSE '' END
			WHERE id::text = $1`, id, runID, string(status), locked.KeepsExecutionChat(options)); err != nil {
			return translate(err, fmt.Sprintf("flow node %s", id))
		}
		if locked.Status == entities.StatusDone && kind == entities.FlowNodeAI && !locked.Repeatable {
			if _, err := tx.Exec(ctx, `DELETE FROM task_conversation WHERE flow_node_id = $1::uuid AND is_primary`, id); err != nil {
				return translate(err, fmt.Sprintf("flow node %s chat", id))
			}
		}
		var err error
		flowNode, err = readFlowNode(ctx, tx, id, flowNodeColumns)
		return err
	})
	return flowNode, err
}

// ReleaseFlowNode checks the holder and any repeating rule in the same update
// that records the result. Only a recurring occurrence retains the claim.
func (s *BoardStore) ReleaseFlowNode(ctx context.Context, id, runID, actor string, result entities.PlayResult) (*entities.FlowNode, error) {
	var flowNode *entities.FlowNode
	err := inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		var workflowID string
		if update := result.Workflow; update != nil {
			workflowID = update.ID
			// Lock the workflow before the flow node, matching workflow deletion's lock order.
			if _, err := tx.Exec(ctx, `SELECT id FROM workflow WHERE id::text = $1 FOR UPDATE`, workflowID); err != nil {
				return translate(err, fmt.Sprintf("workflow %s", workflowID))
			}
		}
		var locked entities.FlowNode
		if err := tx.QueryRow(ctx, `SELECT type, repeatable FROM flow_node
			WHERE id::text = $1 AND run_id = $2 FOR UPDATE`, id, runID).Scan(&locked.Type, &locked.Repeatable); err != nil {
			if err == pgx.ErrNoRows {
				return entities.Conflictf("flow node %s is not held by run %s", id, runID)
			}
			return translate(err, fmt.Sprintf("flow node %s", id))
		}
		status, err := locked.StatusAfterPlay(result.Status)
		if err != nil {
			return err
		}
		if result.RepeatAt != "" {
			// Audit each occurrence and keep its completed output visible between firings.
			tag, err := tx.Exec(ctx, `UPDATE flow_node SET status = 'running'
				WHERE id::text = $1 AND run_id = $2 AND type = 'scheduler' AND NOT archived
					AND scheduled_at = $3 AND status IN ('running', 'ready')`, id, runID, result.RepeatAt)
			if err != nil {
				return translate(err, fmt.Sprintf("flow node %s", id))
			}
			if tag.RowsAffected() == 0 {
				return entities.Conflictf("the recurring Scheduler or its claim has changed")
			}
		}
		tag, err := tx.Exec(ctx, `
			UPDATE flow_node SET run_id = CASE WHEN $6 <> '' THEN run_id END,
				claimed_at = CASE WHEN $6 <> '' THEN claimed_at END, status = $3, output = nullif($4, '')::jsonb,
				completion = CASE WHEN $7 THEN nextval('flow_node_completion') WHEN repeatable AND $3 = 'ready' THEN 0 ELSE completion END
			WHERE id::text = $1 AND run_id = $2 AND ($5 = '' OR archived OR workflow_id::text = $5)`,
			id, runID, string(status), result.Output, workflowID, result.RepeatAt, locked.Repeatable && result.Status == entities.StatusDone)
		if err != nil {
			return translate(err, fmt.Sprintf("flow node %s", id))
		}
		if tag.RowsAffected() == 0 {
			if workflowID != "" {
				return entities.Conflictf("flow node %s is no longer held by run %s in workflow %s", id, runID, workflowID)
			}
			return entities.Conflictf("flow node %s is not held by run %s", id, runID)
		}
		flowNode, err = readFlowNode(ctx, tx, id, flowNodeColumns)
		// A task archived during play can finish its own record only.
		if err != nil || flowNode.Archived || result.Workflow == nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE workflow SET runtime_values = runtime_values || $2::jsonb
			WHERE id::text = $1`, workflowID, result.Workflow.Values)
		if err != nil {
			return translate(err, fmt.Sprintf("workflow %s", workflowID))
		}
		return nil
	})
	return flowNode, err
}

// ReleaseRun frees every flow node a run still holds. What a restart calls.
func (s *BoardStore) ReleaseRun(ctx context.Context, runID string, status entities.FlowNodeStatus, actor string) (int, error) {
	var settled int
	err := inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `
			UPDATE flow_node SET run_id = NULL, claimed_at = NULL,
				status = CASE WHEN type IN ('ai', 'system-script') THEN $2 ELSE 'ready' END,
				completion = CASE WHEN repeatable THEN 0 ELSE completion END
			WHERE run_id = $1`, runID, string(status))
		if err != nil {
			return translate(err, fmt.Sprintf("the flow nodes held by run %s", runID))
		}
		settled = int(tag.RowsAffected())
		return nil
	})
	return settled, err
}

func (s *BoardStore) HeldFlowNodes(ctx context.Context, runID string) ([]entities.FlowNode, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+flowNodeColumns+flowNodeFrom+` WHERE t.run_id = $1
		ORDER BY t.claimed_at`, runID)
	if err != nil {
		return nil, translate(err, "the held flow nodes")
	}
	defer rows.Close()
	out := []entities.FlowNode{}
	for rows.Next() {
		flowNode, err := scanFlowNode(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *flowNode)
	}
	return out, rows.Err()
}

// Keep retained links so a reorder or an added link preserves their routes.
func writeSuccessors(ctx context.Context, tx pgx.Tx, flowNodeID string, nexts []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM flow_node_successor WHERE flow_node_id::text = $1
		AND NOT (successor_id::text = ANY(coalesce($2::text[], '{}')))`, flowNodeID, nexts); err != nil {
		return translate(err, "the branches")
	}
	for i, next := range nexts {
		_, err := tx.Exec(ctx,
			`INSERT INTO flow_node_successor (flow_node_id, successor_id, ordinal) VALUES ($1::uuid, $2::uuid, $3)
			 ON CONFLICT (flow_node_id, successor_id) DO UPDATE SET ordinal = excluded.ordinal
			 WHERE flow_node_successor.ordinal <> excluded.ordinal`,
			flowNodeID, next, i)
		if err != nil {
			return translate(err, fmt.Sprintf("branch %q", next))
		}
	}
	return nil
}

func writeBranchLabels(ctx context.Context, tx pgx.Tx, id string, labels map[string]string) error {
	_, err := tx.Exec(ctx, `UPDATE flow_node_successor SET label = $2::jsonb ->> successor_id::text
		WHERE flow_node_id = $1::uuid AND label IS DISTINCT FROM ($2::jsonb ->> successor_id::text)`, id, labels)
	return translate(err, "the branch labels")
}

func writeRoutes(ctx context.Context, tx pgx.Tx, id string, routes []entities.Route) error {
	if _, err := tx.Exec(ctx, `DELETE FROM flow_node_route WHERE flow_node_id = $1::uuid`, id); err != nil {
		return translate(err, "the routes")
	}
	for i, route := range routes {
		result, err := tx.Exec(ctx, `INSERT INTO flow_node_route (flow_node_id, ordinal, condition, successor_id)
			SELECT id, $2, $3, $4::uuid FROM flow_node WHERE id = $1::uuid AND type IN ('exclusive-gateway', 'system-script')`,
			id, i, route.Condition, route.FlowNode)
		if err != nil {
			return translate(err, fmt.Sprintf("route %d", i+1))
		}
		if result.RowsAffected() == 0 {
			return entities.Invalidf("only exclusive gateways and scripts can have routes")
		}
	}
	return nil
}

// writeTags replaces a flow node's tags. Delete and insert rather than a difference: a tag list is a
// handful of words rewritten whole by the one editor that touches it, and working out which two
// changed would be more code than rewriting three rows.
func writeTags(ctx context.Context, tx pgx.Tx, flowNodeID string, tags []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM flow_node_tag WHERE flow_node_id::text = $1`, flowNodeID); err != nil {
		return translate(err, "the tags")
	}
	for i, tag := range tags {
		_, err := tx.Exec(ctx,
			`INSERT INTO flow_node_tag (flow_node_id, tag, ordinal) VALUES ($1::uuid, $2, $3)`, flowNodeID, tag, i)
		if err != nil {
			return translate(err, fmt.Sprintf("tag %q", tag))
		}
	}
	return nil
}

func (s *BoardStore) ListSchemaValues(ctx context.Context) ([]entities.SchemaValue, error) {
	rows, err := s.pool.Query(ctx, `SELECT n.id::text, n.title, n.value::text, coalesce(n.ui_schema::text, ''), b.slug, b.name
		FROM flow_node n JOIN board b ON b.id = n.board_id
		WHERE n.type = 'value' AND n.value_type = 'json-schema' AND NOT n.archived AND b.archived_at IS NULL
		ORDER BY b.name, n.title, n.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []entities.SchemaValue{}
	for rows.Next() {
		var one entities.SchemaValue
		if err := rows.Scan(&one.ID, &one.Title, &one.Value, &one.UISchema, &one.BoardSlug, &one.BoardName); err != nil {
			return nil, err
		}
		out = append(out, one)
	}
	return out, rows.Err()
}

func (s *BoardStore) FlowNodeSchemaUsed(ctx context.Context, id string) (bool, error) {
	var used bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM flow_node WHERE NOT archived AND (input_type = $1 OR output_type = $1))`, id).Scan(&used)
	return used, err
}

func (s *BoardStore) GroupValuesTypeUsed(ctx context.Context, id string) (bool, error) {
	var used bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(
		SELECT 1 FROM board WHERE values_type = $1
		UNION ALL
		SELECT 1 FROM workflow WHERE values_type = $1
	)`, id).Scan(&used)
	return used, err
}
