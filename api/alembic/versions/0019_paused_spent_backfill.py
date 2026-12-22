"""accumulate every paused work segment, not only the last one

Revision ID: 0019_paused_spent_backfill
Revises: 0018_step_clock_backfill
Create Date: 2026-12-22
"""

from alembic import op

revision = "0019_paused_spent_backfill"
down_revision = "0018_step_clock_backfill"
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
              AND step.spent_minutes = 0
              AND step.spent_seconds = 0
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
        SET clock_started_at = NULL
        FROM orders
        WHERE step.order_id = orders.id
          AND orders.status = 'paused'
          AND step.status = 'in_progress'
          AND step.broken = false
          AND step.clock_started_at IS NOT NULL
        """
    )


def downgrade() -> None:
    # Backfilled spent_minutes/spent_seconds are data repair and are not reversed.
    pass
