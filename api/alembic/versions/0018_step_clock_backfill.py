"""backfill spent time and stop clocks on paused orders

Revision ID: 0018_step_clock_backfill
Revises: 0017_order_cards
Create Date: 2026-12-22
"""

import sqlalchemy as sa
from alembic import op

revision = "0018_step_clock_backfill"
down_revision = "0017_order_cards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "order_steps",
        sa.Column("spent_seconds", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_check_constraint(
        "ck_order_steps_spent_seconds",
        "order_steps",
        "spent_seconds >= 0 AND spent_seconds < 60",
    )
    op.execute(
        """
        UPDATE order_steps
        SET
            spent_minutes = GREATEST(
                0,
                FLOOR(EXTRACT(EPOCH FROM (finished_at - started_at)) / 60)::int
            ),
            spent_seconds = GREATEST(
                0,
                MOD(FLOOR(EXTRACT(EPOCH FROM (finished_at - started_at)))::int, 60)
            )
        WHERE started_at IS NOT NULL
          AND finished_at IS NOT NULL
          AND spent_minutes = 0
          AND spent_seconds = 0
        """
    )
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
        SET clock_started_at = NULL
        FROM orders
        WHERE step.order_id = orders.id
          AND orders.status = 'paused'
          AND step.status = 'in_progress'
          AND step.broken = false
          AND step.clock_started_at IS NOT NULL
        """
    )
    op.execute(
        """
        UPDATE order_steps AS step
        SET
            spent_minutes = src.work_seconds / 60,
            spent_seconds = src.work_seconds % 60,
            clock_started_at = src.clock_started_at
                - make_interval(secs => src.work_seconds % 60)
        FROM (
            SELECT
                step.id,
                COALESCE(resume.resumed_at, step.started_at) AS clock_started_at,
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
            FROM order_steps AS step
            JOIN orders ON orders.id = step.order_id
            LEFT JOIN LATERAL (
                SELECT MAX(created_at) AS resumed_at
                FROM audit_events
                WHERE entity_type = 'order'
                  AND entity_id = orders.id
                  AND field = 'status'
                  AND old_value = 'paused'
                  AND new_value = 'in_progress'
                  AND created_at >= step.started_at
            ) AS resume ON true
            WHERE orders.status = 'in_progress'
              AND step.status = 'in_progress'
              AND step.broken = false
              AND step.started_at IS NOT NULL
              AND (
                    step.clock_started_at IS NULL
                    OR step.clock_started_at = step.started_at
                  )
        ) AS src
        WHERE step.id = src.id
        """
    )


def downgrade() -> None:
    op.drop_constraint("ck_order_steps_spent_seconds", "order_steps", type_="check")
    op.drop_column("order_steps", "spent_seconds")
