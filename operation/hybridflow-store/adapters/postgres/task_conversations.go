package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

const conversationColumns = `max(conversation_id) FILTER (WHERE is_primary) AS primary_id,
    array_agg(conversation_id ORDER BY conversation_id) FILTER (WHERE NOT is_primary) AS secondary_ids`

// Only these two sets of schema identifiers enter membership queries.
type conversationTable struct {
	table, key, owner, touch string
}

var (
	taskLinks  = conversationTable{"task_conversation", "flow_node_id", "flow_node", "title = title"}
	boardLinks = conversationTable{"board_conversation", "board_id", "board", "name = name"}
)

func (s *BoardStore) TaskConversationIDs(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT c.conversation_id FROM task_conversation c
		JOIN flow_node n ON n.id = c.flow_node_id WHERE NOT n.archived ORDER BY c.conversation_id`)
	if err != nil {
		return nil, translate(err, "task conversation references")
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (s *BoardStore) BoardConversationIDs(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT conversation_id FROM board_conversation ORDER BY conversation_id`)
	if err != nil {
		return nil, translate(err, "conversation references")
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (s *BoardStore) ConversationTasks(ctx context.Context, id string) ([]entities.ConversationTask, error) {
	rows, err := s.pool.Query(ctx, `SELECT b.slug, n.id::text, n.title, n.container_profile FROM task_conversation c
        JOIN flow_node n ON n.id = c.flow_node_id JOIN board b ON b.id = n.board_id
        WHERE c.conversation_id = $1 AND NOT n.archived ORDER BY n.id`, id)
	if err != nil {
		return nil, translate(err, "conversation tasks")
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[entities.ConversationTask])
}

func (c conversationTable) insert(ctx context.Context, tx pgx.Tx, ownerID string, links entities.ConversationLinks) error {
	ids := links.IDs()
	if len(ids) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO `+c.table+` (`+c.key+`, conversation_id, is_primary)
        SELECT $1::uuid, id, id = $3 FROM unnest($2::text[]) AS id
        ON CONFLICT (`+c.key+`, conversation_id) DO NOTHING`, ownerID, ids, links.Primary)
	return translate(err, "conversation links")
}

// Read after locking the owner. Concurrent edits share its revision and change event.
func (c conversationTable) edit(ctx context.Context, tx pgx.Tx, ownerID string, primary *string, edit *entities.ConversationEdit) (entities.ConversationLinks, error) {
	var links entities.ConversationLinks
	var current *string
	err := tx.QueryRow(ctx, `SELECT `+conversationColumns+` FROM `+c.table+` WHERE `+c.key+` = $1::uuid`, ownerID).
		Scan(&current, &links.Secondary)
	if err != nil {
		return links, err
	}
	links.Primary = stringOr(current)
	changed, err := links.Apply(primary, edit)
	if err != nil {
		return links, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM `+c.table+` WHERE `+c.key+` = $1::uuid
        AND (conversation_id <> ALL($2::text[]) OR is_primary <> (conversation_id = $3))`,
		ownerID, changed.IDs(), changed.Primary); err != nil {
		return links, err
	}
	return changed, c.insert(ctx, tx, ownerID, changed)
}

func (s *BoardStore) UnlinkConversation(ctx context.Context, id, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		if err := boardLinks.unlink(ctx, tx, id); err != nil {
			return err
		}
		return taskLinks.unlink(ctx, tx, id)
	})
}

func (c conversationTable) unlink(ctx context.Context, tx pgx.Tx, id string) error {
	rows, err := tx.Query(ctx, `SELECT n.id::text FROM `+c.owner+` n JOIN `+c.table+` c ON c.`+c.key+` = n.id
        WHERE c.conversation_id = $1 ORDER BY n.id FOR UPDATE OF n`, id)
	if err != nil {
		return err
	}
	locked, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(locked) == 0 {
		return err
	}
	// A concurrent promotion may have replaced a row while we were waiting for the locks.
	_, err = tx.Exec(ctx, `WITH removed AS (
        DELETE FROM `+c.table+` WHERE conversation_id = $1 AND `+c.key+` = ANY($2::uuid[])
        RETURNING `+c.key+`
    )
    UPDATE `+c.owner+` SET `+c.touch+` WHERE id IN (SELECT `+c.key+` FROM removed)`, id, locked)
	return translate(err, "conversation references")
}
