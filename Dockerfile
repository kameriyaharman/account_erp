# ClearTally: one container that serves the React app and the Laravel API.
# Good for test / small installs (Railway, Render, any Docker host).
# For a bigger production server, see docs/DEPLOY.md (nginx + php-fpm).

FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npx vite build

FROM php:8.3-cli-bookworm
ADD --chmod=0755 https://github.com/mlocati/docker-php-extension-installer/releases/latest/download/install-php-extensions /usr/local/bin/
RUN install-php-extensions pdo_mysql zip gd intl bcmath opcache \
    && apt-get update && apt-get install -y --no-install-recommends qpdf unzip python3-pip \
    && pip3 install --no-cache-dir --break-system-packages msoffcrypto-tool \
    && rm -rf /var/lib/apt/lists/* \
    && printf 'opcache.enable_cli=1\nopcache.memory_consumption=192\nopcache.validate_timestamps=0\nmemory_limit=512M\nupload_max_filesize=64M\npost_max_size=70M\nmax_execution_time=600\n' > /usr/local/etc/php/conf.d/zz-app.ini
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /app
COPY backend/composer.json backend/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --prefer-dist --no-interaction
COPY backend/ ./
RUN composer dump-autoload --optimize --no-dev \
    && mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
    && chmod -R 777 storage bootstrap/cache
COPY --from=web /web/dist/ ./public/

ENV APP_ENV=production APP_DEBUG=false LOG_CHANNEL=stderr \
    CACHE_STORE=file SESSION_DRIVER=file QUEUE_CONNECTION=sync \
    PHP_CLI_SERVER_WORKERS=4 PORT=8080
EXPOSE 8080

CMD php artisan migrate --force \
    && php artisan demo:seed \
    && (php artisan gstin:check --probe || true) \
    && php artisan config:cache \
    && php artisan serve --host=0.0.0.0 --port=$PORT --no-reload
