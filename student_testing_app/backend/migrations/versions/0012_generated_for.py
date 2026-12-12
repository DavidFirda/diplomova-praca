"""generovanie úloh na pozadí

  - questions.generated_for    študent, pre ktorého model úlohu vygeneroval (generovanie na pozadí,
                               services/task_prefetch.py); kým ju nedostane, je pre neho "pripravená".
                               Ostatní študenti ju môžu dostať z banky ako každú inú úlohu.

Idempotentná migrácia (stĺpec/index sa pridá, len ak ešte neexistuje).

Revision ID: 0012
Revises: 0011
"""
from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "generated_for" not in {c["name"] for c in inspector.get_columns("questions")}:
        op.add_column("questions", sa.Column("generated_for", sa.Integer(), nullable=True))
    if "ix_questions_generated_for" not in {i["name"] for i in inspector.get_indexes("questions")}:
        op.create_index("ix_questions_generated_for", "questions", ["generated_for"])


def downgrade():
    op.drop_index("ix_questions_generated_for", table_name="questions")
    op.drop_column("questions", "generated_for")
