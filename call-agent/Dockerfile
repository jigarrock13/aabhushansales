FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY agent.py server.py business.md ./
COPY web ./web
RUN useradd --create-home agent && mkdir data && chown agent data
USER agent
CMD ["sh", "-c", "exec uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000} --no-access-log"]
