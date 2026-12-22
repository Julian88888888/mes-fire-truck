"""stop paused clocks without inventing idle minutes

Revision ID: 0021_paused_no_journal
Revises: 0020_pause_work_segments
Create Date: 2026-12-22
"""

from alembic import op

revision = "0021_paused_no_journal"
down_revision = "0020_pause_work_segments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE order_steps AS step
        SET
            spent_minutes = src.work_seconds / 60,
            spent_seconds = src.work_seconds % 60,
            clock_started_at = NULL
        FROM (
            SELECT
                step.id,
                pause.work_seconds
            FROM order_steps AS step
            JOIN orders ON orders.id = step.order_id
            JOIN LATERAL (
                SELECT
                    COALESCE((
                        SELECT SUM(GREATEST(
                            0,
                            FLOOR(EXTRACT(EPOCH FROM (seg.ended_at - seg.started_at)))::int
                        ))
                        FROM (
                            SELECT
                                starts.at AS started_at,
                                (
                                    SELECT MIN(paused.created_at)
                                    FROM audit_events AS paused
                                    WHERE paused.entity_type = 'order'
                                      AND paused.entity_id = orders.id
                                      AND paused.field = 'status'
                                      AND paused.new_value = 'paused'
                                      AND paused.created_at >= starts.at
                                ) AS ended_at
                            FROM (
                                SELECT step.started_at AS at
                                UNION ALL
                                SELECT resumed.created_at
                                FROM audit_events AS resumed
                                WHERE resumed.entity_type = 'order'
                                  AND resumed.entity_id = orders.id
                                  AND resumed.field = 'status'
                                  AND resumed.old_value = 'paused'
                                  AND resumed.new_value = 'in_progress'
                                  AND resumed.created_at >= step.started_at
                            ) AS starts
                        ) AS seg
                        WHERE seg.ended_at IS NOT NULL
                    ), 0) AS work_seconds
            ) AS pause ON true
            WHERE orders.status = 'paused'
              AND step.status = 'in_progress'
              AND step.broken = false
              AND step.started_at IS NOT NULL
              AND EXISTS (
                    SELECT 1
                    FROM audit_events
                    WHERE entity_type = 'order'
                      AND entity_id = orders.id
                      AND field = 'status'
                      AND new_value = 'paused'
                      AND created_at >= step.started_at
                  )
        ) AS src
        WHERE step.id = src.id
        """
    )
    op.execute(
        """
        UPDATE order_steps AS step
        SET
            spent_minutes = 0,
            spent_seconds = 0,
            clock_started_at = NULL
        FROM orders
        WHERE step.order_id = orders.id
          AND orders.status = 'paused'
          AND step.status = 'in_progress'
          AND step.broken = false
          AND step.started_at IS NOT NULL
          AND NOT EXISTS (
                SELECT 1
                FROM audit_events
                WHERE entity_type = 'order'
                  AND entity_id = orders.id
                  AND field = 'status'
                  AND new_value = 'paused'
                  AND created_at >= step.started_at
              )
        """
    )


def downgrade() -> None:
    # Data repair: previous spent_minutes, spent_seconds, and clock_started_at
    # are not stored, so this revision cannot restore them.
    return
