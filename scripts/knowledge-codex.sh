#!/bin/sh

exec "${MWS_KNOWLEDGE_CODEX_BINARY:-codex}" --disable image_generation "$@"
