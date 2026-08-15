#!/bin/bash
set -e

echo "[post-merge] Installing dependencies..."
npm install --legacy-peer-deps

echo "[post-merge] Generating Prisma client..."
npx prisma generate

echo "[post-merge] Applying database migrations..."
npx prisma migrate deploy

echo "[post-merge] Done."
