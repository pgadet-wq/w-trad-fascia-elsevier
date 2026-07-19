import os
from pathlib import Path
from dotenv import load_dotenv

# Chargement robuste du .env :
# - chemin explicite (à côté de ce fichier) => indépendant du répertoire courant
#   d'où est lancé streamlit/python ;
# - encoding utf-8-sig => tolère un éventuel BOM en tête de fichier (sinon la
#   première variable devient "﻿MISTRAL_API_KEY" et n'est jamais lue).
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env", encoding="utf-8-sig")

class Config:
    MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY", "")
    DEBUG = os.getenv("DEBUG", "False").lower() == "true"
    MAX_TOKENS = int(os.getenv("MAX_TOKENS", "2000"))
    TEMPERATURE = float(os.getenv("TEMPERATURE", "0.2"))
    MODEL = os.getenv("MODEL", "mistral-large-latest")
    BATCH_SIZE = int(os.getenv("BATCH_SIZE", "6"))
    GLOSSAIRE_PATH = os.getenv("GLOSSAIRE_PATH", "data/glossaire.csv")
    MEMORY_PATH = os.getenv("MEMORY_PATH", "memory/fascia_memory.json")

config = Config()
