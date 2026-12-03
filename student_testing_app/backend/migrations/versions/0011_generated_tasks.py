"""generované úlohy a typy chýb

  - questions.source           "dataset" (final_dataset.csv) | "generated" (vytvoril jazykový model)
  - questions.mistake_type     typ chyby v IncorrectOutput (services/mistakes.py)
  - questions.generation_json  pri generovaných: model, pre koho, aký typ chyby mala precvičiť, kontrola...
  - questions.created_at       kedy otázka vznikla (pri datasete NULL)
  - task_attempts.mistake_type typ chyby v nesprávnom pokuse študenta
  - index questions(category, subcategory) - výber úlohy podľa podkategórie

Idempotentná migrácia (stĺpec/index sa pridá, len ak ešte neexistuje).

Revision ID: 0011
Revises: 0010
"""
from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def _columns(inspector, table):
    return {c["name"] for c in inspector.get_columns(table)}


def upgrade():
    inspector = sa.inspect(op.get_bind())

    q_cols = _columns(inspector, "questions")
    if "source" not in q_cols:
        op.add_column("questions", sa.Column("source", sa.String(20), nullable=False, server_default="dataset"))
    if "mistake_type" not in q_cols:
        op.add_column("questions", sa.Column("mistake_type", sa.String(40), nullable=True))
    if "generation_json" not in q_cols:
        op.add_column("questions", sa.Column("generation_json", sa.Text(), nullable=True))
    if "created_at" not in q_cols:
        op.add_column("questions", sa.Column("created_at", sa.DateTime(), nullable=True))
    if "ix_questions_category_subcategory" not in {i["name"] for i in inspector.get_indexes("questions")}:
        op.create_index("ix_questions_category_subcategory", "questions", ["category", "subcategory"])

    if "mistake_type" not in _columns(inspector, "task_attempts"):
        op.add_column("task_attempts", sa.Column("mistake_type", sa.String(40), nullable=True))


def downgrade():
    op.drop_column("task_attempts", "mistake_type")
    op.drop_index("ix_questions_category_subcategory", table_name="questions")
    op.drop_column("questions", "created_at")
    op.drop_column("questions", "generation_json")
    op.drop_column("questions", "mistake_type")
    op.drop_column("questions", "source")
