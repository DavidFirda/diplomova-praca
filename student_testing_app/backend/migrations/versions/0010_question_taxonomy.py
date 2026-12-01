"""nová taxonómia úloh: questions.concepts, questions.active, student_answers.answered_at

  - questions.concepts:         koncepty úlohy zo stĺpca Concepts v CSV (oddelené "|")
  - questions.active:           False = otázka už nie je v final_dataset.csv; ostáva v DB,
                                lebo na ňu môžu odkazovať staré odpovede/úlohy, ale
                                nevyberá sa do nových úloh
  - student_answers.answered_at čas odpovede (predtest/test) - na časovú os vývoja
                                znalostí v štatistikách; staré odpovede ho nemajú (NULL)

Hodnoty stĺpcov otázok dopĺňa `flask bootstrap` (sync_questions) z CSV.
Idempotentná migrácia (stĺpec sa pridá, len ak ešte neexistuje).

Revision ID: 0010
Revises: 0009
"""
from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def _columns(inspector, table):
    return {c["name"] for c in inspector.get_columns(table)}


def upgrade():
    inspector = sa.inspect(op.get_bind())

    q_cols = _columns(inspector, "questions")
    if "concepts" not in q_cols:
        op.add_column("questions", sa.Column("concepts", sa.Text(), nullable=True))
    if "active" not in q_cols:
        op.add_column("questions", sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()))

    if "answered_at" not in _columns(inspector, "student_answers"):
        op.add_column("student_answers", sa.Column("answered_at", sa.DateTime(), nullable=True))


def downgrade():
    op.drop_column("student_answers", "answered_at")
    op.drop_column("questions", "active")
    op.drop_column("questions", "concepts")
