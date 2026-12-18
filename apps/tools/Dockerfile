# syntax=docker/dockerfile:1
# Dịch vụ "Công cụ": worker xử lý tờ khai/hóa đơn/tỷ giá + TaxAI (cùng một image, khác lệnh chạy).
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 TOOLS_DATA=/data/tools APPDATA=/data/tools/state HOME=/data/tools/state
# libgl1/libglib2.0-0: cần cho thư viện đọc ảnh/OCR (RapidOCR/OpenCV); tini: dọn tiến trình con
RUN apt-get update && apt-get install -y --no-install-recommends tini libgl1 libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/* \
 && useradd -r -u 10001 -m taxflow && mkdir -p /data/tools/state && chown -R taxflow /data
WORKDIR /app
COPY apps/tools/requirements.txt ./
RUN pip install -r requirements.txt
COPY apps/tools/vendor ./vendor
COPY apps/tools/tools_service ./tools_service
ENV PYTHONPATH=/app:/app/vendor/double_n_tool
USER taxflow
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --retries=5 CMD python -c "import os,sys,urllib.request as u; p=os.environ.get('HEALTH_PORT'); sys.exit(0) if not p else u.urlopen('http://127.0.0.1:'+p+'/healthz',timeout=4)"
ENTRYPOINT ["/usr/bin/tini","--"]
# Mặc định: worker. Dịch vụ taxai ghi đè lệnh trong docker-compose.
CMD ["python", "-m", "tools_service.worker"]
