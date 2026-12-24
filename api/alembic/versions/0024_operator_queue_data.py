"""copy current assignees into step teams

Revision ID: 0024_operator_queue_data
Revises: 0023_operator_queue
Create Date: 2026-12-24
"""

from alembic import op

revision = "0024_operator_queue_data"
down_revision = "0023_operator_queue"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        INSERT INTO order_step_assignees (step_id, user_id)
        SELECT id, assignee_id
        FROM order_steps
        WHERE assignee_id IS NOT NULL
        ON CONFLICT DO NOTHING
        """
    )
    op.execute(
        """
        INSERT INTO order_step_assignees (step_id, user_id)
        SELECT step.id, users.id
        FROM order_steps AS step
        JOIN orders ON orders.id = step.order_id
        JOIN user_operations ON user_operations.operation_id = step.operation_id
        JOIN users ON users.id = user_operations.user_id
        JOIN roles ON roles.id = users.role_id
        WHERE orders.status IN ('in_progress', 'paused')
          AND step.status IN ('waiting', 'queued', 'assigned', 'in_progress')
          AND roles.code = 'executor'
          AND users.status = 'active'
          AND users.absence = 'none'
        ON CONFLICT DO NOTHING
        """
    )
    op.execute(
        """
        UPDATE order_steps
        SET assignee_id = NULL, assigned_at = NULL
        WHERE status IN ('waiting', 'queued', 'assigned')
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE order_steps AS step
        SET assignee_id = team.user_id
        FROM (
            SELECT step_id, MIN(user_id) AS user_id
            FROM order_step_assignees
            GROUP BY step_id
        ) AS team
        WHERE step.id = team.step_id
          AND step.assignee_id IS NULL
        """
    )
    op.execute("DELETE FROM order_step_assignees")
