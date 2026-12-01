FROM node:22-alpine AS frontend

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim

WORKDIR /app

# Inštalácia závislostí
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Zdrojový kód
COPY backend /app/backend
COPY --from=frontend /frontend/dist /app/frontend/dist
COPY final_dataset.csv /app/
COPY entrypoint.sh /app/

EXPOSE 5000

# Štart (pozri entrypoint.sh): migrácie DB -> naplnenie DB -> gunicorn.
CMD ["sh", "entrypoint.sh"]
