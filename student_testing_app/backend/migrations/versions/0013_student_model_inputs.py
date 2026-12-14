"""vstupy modelu študenta: istota pri pokuse, tlačidlo Neviem

  - task_attempts.self_confidence   "sure" | "unsure" | NULL - nepovinná voľba študenta pred
                                    odoslaním (metakognícia: kalibrácia istoty v modeli študenta)
  - task_assignments.gave_up        študent zvolil "Neviem" - úloha je nevyriešená, ukáže sa
                                    riešenie (v modeli študenta dôkaz e = 0, typ chyby "neviem")

Idempotentná migrácia (stĺpec sa pridá, len ak ešte neexistuje).

Revision ID: 0013
Revises: 0012
"""
from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def _columns(inspector, table):
    return {c["name"] for c in inspector.get_columns(table)}


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "self_confidence" not in _columns(inspector, "task_attempts"):
        op.add_column("task_attempts", sa.Column("self_confidence", sa.String(10), nullable=True))
    if "gave_up" not in _columns(inspector, "task_assignments"):
        op.add_column("task_assignments",
                      sa.Column("gave_up", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("task_assignments", "gave_up")
    op.drop_column("task_attempts", "self_confidence")
