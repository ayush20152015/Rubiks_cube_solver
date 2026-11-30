"""
Vercel serverless entry point.

Serves the cube scanning and solving API (``/api/v1/cube/...``) from the
backend package as a lightweight ASGI app, next to the static frontend. Only
the routes the web app needs are mounted, so the function does not pull in
TensorFlow, authentication storage or monitoring.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))

from fastapi import FastAPI  # noqa: E402

from routes import cube  # noqa: E402

app = FastAPI(title="Rubik's Cube Solver API", docs_url='/api/docs', openapi_url='/api/openapi.json')
# The platform may or may not strip the /api mount prefix before the request
# reaches the app, so serve the routes under both paths.
app.include_router(cube.router, prefix='/api/v1')
app.include_router(cube.router, prefix='/v1', include_in_schema=False)


@app.get('/api/health')
@app.get('/health', include_in_schema=False)
async def health():
    return {'status': 'ok'}
