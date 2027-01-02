package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

// Search projects identifiers, labels and group descriptions. LIMIT covers the three kinds together.
// strpos treats punctuation and SQL wildcard characters in user text literally.
func (s *BoardStore) Search(ctx context.Context, q entities.BoardSearch) ([]entities.SearchHit, error) {
	rows, err := s.pool.Query(ctx, `
		WITH boards AS (
			SELECT id, name, description, slug, archived_at IS NOT NULL AS archived FROM board
			WHERE ($1 OR archived_at IS NULL) AND ($2 = '' OR slug = $2 OR id::text = $2)
		), hits AS (
			SELECT 'board' AS kind, b.id::text AS id, b.name, b.description, b.slug, '' AS workflow, '' AS type, '' AS status, false AS enabled, b.archived
			FROM boards b WHERE ($3 IN ('', 'board')) AND $4 = '' AND $5 = '' AND $6 = ''
				AND (strpos(lower(b.name), lower($7)) > 0 OR strpos(lower(b.description), lower($7)) > 0 OR strpos(b.slug, lower($7)) > 0 OR b.id::text = $7)
			UNION ALL
			SELECT 'workflow', w.id::text, w.name, w.description, b.slug, '', '', '', false, b.archived
			FROM boards b JOIN workflow w ON w.board_id = b.id
			WHERE ($3 IN ('', 'workflow')) AND $4 = '' AND $5 = '' AND $6 = ''
				AND (strpos(lower(w.name), lower($7)) > 0 OR strpos(lower(w.description), lower($7)) > 0 OR w.id::text = $7)
			UNION ALL
			SELECT 'card', n.id::text, n.title, '', b.slug, coalesce(n.workflow_id::text, ''), n.type, n.status, n.kiao_ready_enabled, b.archived OR n.archived
			FROM boards b JOIN flow_node n ON n.board_id = b.id LEFT JOIN task k ON k.flow_node_id = n.id
			WHERE ($3 IN ('', 'card')) AND ($1 OR NOT n.archived) AND ($4 = '' OR n.type = $4) AND ($5 = '' OR n.status = $5)
				AND ($6 = '' OR EXISTS (SELECT 1 FROM flow_node_tag t WHERE t.flow_node_id=n.id AND lower(t.tag)=lower($6)))
				AND ($7 = '' OR n.id::text = $7 OR strpos(lower(concat_ws(' ', n.title, k.body, n.note, n.role_id, n.role_description)), lower($7)) > 0)
		)
		SELECT kind,id,name,description,slug,workflow,type,status,enabled,archived FROM hits
		ORDER BY slug,kind,lower(name),id LIMIT $8 OFFSET $9`,
		q.Archived, q.Board, q.Kind, q.Type, q.Status, q.Tag, q.Query, q.Limit, q.Offset)
	if err != nil {
		return nil, translate(err, "board search")
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[entities.SearchHit])
}
