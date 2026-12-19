package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

const taskConversationColumns = `max(conversation_id) FILTER (WHERE is_primary) AS primary_id,
	array_agg(conversation_id ORDER BY conversation_id) FILTER (WHERE NOT is_primary) AS secondary_ids`

func (s *BoardStore) TaskConversationIDs(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT conversation_id FROM task_conversation ORDER BY conversation_id`)
	if err != nil {
		return nil, translate(err, "task conversation references")
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (s *BoardStore) ConversationTasks(ctx context.Context, id string) ([]entities.ConversationTask, error) {
	rows, err := s.pool.Query(ctx, `SELECT b.slug, n.id::text, n.title, n.container_profile FROM task_conversation c
		JOIN flow_node n ON n.id = c.flow_node_id JOIN board b ON b.id = n.board_id
		WHERE c.conversation_id = $1 ORDER BY n.id`, id)
	if err != nil {
		return nil, translate(err, "conversation tasks")
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[entities.ConversationTask])
}

func insertTaskConversations(ctx context.Context, tx pgx.Tx, nodeID string, links entities.TaskConversations) error {
	ids := links.IDs()
	if len(ids) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO task_conversation (flow_node_id, conversation_id, is_primary)
		SELECT $1::uuid, id, id = $3 FROM unnest($2::text[]) AS id
		ON CONFLICT (flow_node_id, conversation_id) DO NOTHING`, nodeID, ids, links.Primary)
	return translate(err, "task conversations")
}

// The caller holds the flow node row lock. All membership writes share its revision and change event.
func editTaskConversation(ctx context.Context, tx pgx.Tx, nodeID string, patch entities.FlowNodePatch) error {
	var links entities.TaskConversations
	var primary *string
	err := tx.QueryRow(ctx, `SELECT `+taskConversationColumns+` FROM task_conversation WHERE flow_node_id = $1::uuid`, nodeID).
		Scan(&primary, &links.Secondary)
	if err != nil {
		return err
	}
	links.Primary = stringOr(primary)
	changed, err := links.Apply(patch.ConversationID, patch.Conversation)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM task_conversation WHERE flow_node_id = $1::uuid
		AND (conversation_id <> ALL($2::text[]) OR is_primary <> (conversation_id = $3))`,
		nodeID, changed.IDs(), changed.Primary); err != nil {
		return err
	}
	return insertTaskConversations(ctx, tx, nodeID, changed)
}

// A conversation can be referenced by several tasks, including tasks on archived boards.
func (s *BoardStore) UnlinkConversation(ctx context.Context, id, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT n.id::text FROM flow_node n JOIN task_conversation c ON c.flow_node_id = n.id
			WHERE c.conversation_id = $1 ORDER BY n.id FOR UPDATE OF n`, id)
		if err != nil {
			return err
		}
		locked, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil || len(locked) == 0 {
			return err
		}
		// Read membership again after acquiring the locks. A concurrent promotion may have replaced a row.
		_, err = tx.Exec(ctx, `WITH removed AS (
			DELETE FROM task_conversation WHERE conversation_id = $1 AND flow_node_id = ANY($2::uuid[])
			RETURNING flow_node_id
		)
		UPDATE flow_node SET title = title WHERE id IN (SELECT flow_node_id FROM removed)`, id, locked)
		return translate(err, "task conversation references")
	})
}
