FROM php:8.3-fpm

ARG UID=1000
ARG GID=1000

RUN apt-get update \
  && apt-get install -y --no-install-recommends git unzip mariadb-client libpng-dev libjpeg-dev libwebp-dev libzip-dev \
  && docker-php-ext-configure gd --with-jpeg --with-webp \
  && docker-php-ext-install gd pdo_mysql zip opcache \
  && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

# The repository is bind mounted; matching the host user keeps both sides
# able to write to it.
RUN groupmod -o -g ${GID} www-data && usermod -o -u ${UID} -g ${GID} www-data \
  && mkdir -p /var/www/.composer && chown www-data: /var/www/.composer

RUN { \
    echo 'memory_limit = 2G'; \
    echo 'max_execution_time = 300'; \
    echo 'opcache.memory_consumption = 256'; \
    echo 'realpath_cache_size = 4M'; \
  } > /usr/local/etc/php/conf.d/demo.ini

USER www-data
