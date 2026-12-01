import os
from datetime import timedelta

from dotenv import load_dotenv
from flask import Flask, Response, send_from_directory
from flask_cors import CORS
from flask_session import Session

from bootstrap import register_cli
from extensions import login_manager, migrate
from models import db

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_FOLDER = os.path.join(BASE_DIR, "../frontend/dist")
MIGRATIONS_DIR = os.path.join(BASE_DIR, "migrations")

PAGE_ROUTES = [
    "",
    "login",
    "register",
    "forgot-password",
    "reset-password",
    "change-password",
    "dashboard",
    "profile",
    "predtest",
    "hlavnytest",
    "analyza",
    "feedback",
    "feedback-form",
    "feedback-visualization",
    "algorithm-comparison",
    "admin-users",
    "admin-feedback",
    "cvicenia",
    "cvicenie",
    "admin-exercises",
    "admin-tests",
    "admin-user-exercises",
    "ulohy",
    "admin-user-ulohy",
    "admin-user-tests",
    "admin-assistant",
    "admin-materials",
    "materialy",
]


def _require_env(name, why):
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"{name} nie je nastavený v .env! {why}")
    return value


def create_app():
    app = Flask(__name__, static_folder=FRONTEND_FOLDER, template_folder=FRONTEND_FOLDER)

    app.secret_key = _require_env(
        "FLASK_SECRET_KEY",
        "Bez neho by boli session cookies podpísané predvídateľným kľúčom.",
    )
    app.config["SQLALCHEMY_DATABASE_URI"] = _require_env("DATABASE_URL", "Pozri .env.example.")
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    # Connection pool - drží otvorené spojenia na DB (Neon), aby sa pri každom
    # requeste neotváralo nové. pool_pre_ping overí, či je spojenie živé.
    app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {
        "pool_size": 5,
        "max_overflow": 10,
        "pool_recycle": 280,      # Neon zatvára nečinné spojenia
        "pool_pre_ping": True,
        "pool_timeout": 30,
    }
    app.config["ADMIN_TOKEN"] = os.getenv("ADMIN_TOKEN")
    # URL, z ktorej sa generuje odkaz na reset hesla v e-maile
    app.config["FRONTEND_BASE_URL"] = os.getenv("FRONTEND_BASE_URL", "http://localhost:5000")

    # Server-side session v DB (cookie nesie len podpísané session ID). Vďaka tomu
    # appka prežije reštart aj beh na viacerých workeroch.
    app.config["SESSION_TYPE"] = "sqlalchemy"
    app.config["SESSION_SQLALCHEMY"] = db
    app.config["SESSION_SQLALCHEMY_TABLE"] = "flask_sessions"
    app.config["SESSION_PERMANENT"] = False     # cookie zanikne po zatvorení prehliadača
    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)
    app.config["SESSION_USE_SIGNER"] = True
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    # V produkcii (https) nastav SESSION_COOKIE_SECURE=true; lokálne (http) musí byť false.
    app.config["SESSION_COOKIE_SECURE"] = os.getenv("SESSION_COOKIE_SECURE", "false").lower() == "true"

    db.init_app(app)
    migrate.init_app(app, db, directory=MIGRATIONS_DIR)
    login_manager.init_app(app)
    Session(app)
    CORS(app, supports_credentials=True)
    register_cli(app)
    from services.ai.cli import register_ai_cli
    register_ai_cli(app)
    # nahrávanie materiálov kurzu (knihy v PDF môžu mať desiatky MB)
    app.config["MAX_CONTENT_LENGTH"] = (int(os.getenv("MATERIALS_MAX_MB", "200")) + 10) * 1024 * 1024

    _register_blueprints(app)
    _register_frontend(app)
    return app


def _register_blueprints(app):
    from routes.admin_api_routes import admin_api_bp
    from routes.admin_exercise_routes import admin_exercise_bp
    from routes.admin_routes import admin_bp
    from routes.admin_ulohy_routes import admin_ulohy_bp
    from routes.api_routes import api_bp
    from routes.auth_routes import auth_bp
    from routes.exercise_routes import exercise_bp
    from routes.invite_routes import invite_admin_bp, invite_public_bp
    from routes.ulohy_routes import ulohy_bp
    from routes.assistant_routes import assistant_bp
    from routes.admin_assistant_routes import admin_assistant_bp
    from routes.materials_routes import admin_materials_bp, materials_bp
    import models_ai         # noqa: F401
    import models_exercises  # noqa: F401  (modely sa musia načítať pre migrácie)
    import models_invites    # noqa: F401
    import models_ulohy      # noqa: F401

    app.register_blueprint(auth_bp, url_prefix="/api/auth")
    app.register_blueprint(api_bp, url_prefix="/api")
    app.register_blueprint(admin_bp, url_prefix="/admin")
    app.register_blueprint(admin_api_bp, url_prefix="/api/admin")
    app.register_blueprint(exercise_bp, url_prefix="/api/exercises")
    app.register_blueprint(admin_exercise_bp, url_prefix="/api/admin/exercises")
    app.register_blueprint(ulohy_bp, url_prefix="/api/ulohy")
    app.register_blueprint(admin_ulohy_bp, url_prefix="/api/admin/ulohy")
    app.register_blueprint(invite_public_bp, url_prefix="/api/invites")
    app.register_blueprint(invite_admin_bp, url_prefix="/api/admin/invitations")
    app.register_blueprint(assistant_bp, url_prefix="/api/assistant")
    app.register_blueprint(admin_assistant_bp, url_prefix="/api/admin/assistant")
    app.register_blueprint(materials_bp, url_prefix="/api/materials")
    app.register_blueprint(admin_materials_bp, url_prefix="/api/admin/materials")


def _register_frontend(app):
    def _no_cache(resp):
        resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return resp

    def _index():
        return _no_cache(send_from_directory(FRONTEND_FOLDER, "index.html"))

    for route_path in PAGE_ROUTES:
        app.add_url_rule(
            f"/{route_path}",
            endpoint=f"page_{route_path or 'index'}",
            view_func=_index,
        )

    @app.route("/config.js")
    def serve_config():
        js = f"""
            const ACCESS_CODE = '{os.getenv("APP_ACCESS_CODE", "")}';
            const token = '{os.getenv("ADMIN_TOKEN", "")}';
        """
        return Response(js.strip(), mimetype="application/javascript")

    @app.route("/css/<path:filename>")
    def serve_css(filename):
        return _no_cache(send_from_directory(os.path.join(FRONTEND_FOLDER, "css"), filename))

    @app.route("/assets/<path:filename>")
    def serve_assets(filename):
        return send_from_directory(os.path.join(FRONTEND_FOLDER, "assets"), filename)

    @app.route("/health")
    def health():
        return "OK", 200

    @app.errorhandler(404)
    def not_found(e):
        return _index()


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=os.getenv("FLASK_DEBUG", "false").lower() == "true")
