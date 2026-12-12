# Mão de Ofertas

A deal browser for Brazilian Black Friday that shows one offer at a time as a playing card: hold it, pass it, and build a shareable list. Offers come live from Brazilian stores and deal communities, are cleaned and ranked on the server, and are checked against price history to flag fake discounts.

Live: [maodeofertas.com.br](https://maodeofertas.com.br)

## Stack

Vite, React 19, TypeScript and Tailwind CSS v4 on the client. The API is a runtime-agnostic TypeScript router served through serverless functions, with key-value and SQL storage for caching, short links and price history.

## Structure

```
src/          React app (deck, cart, search, legal pages, stats panel)
shared/       types and logic used by both client and server (ranking, stores, pricing)
server/       API router: feeds, search, catalog, price history, auth, link cleaning
functions/    thin serverless adapter for /api/*
public/       static assets
scripts/      build-time generation of the static legal pages
```

## Run locally

```bash
npm install
npm run dev
```

The dev server runs the same API router inside Vite, with an in-memory cache.
