import os
from dotenv import load_dotenv

# Charger les variables d'environnement depuis .env
load_dotenv()

class Config:
    MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY", "")
    DEBUG = os.getenv("DEBUG", "False").lower() == "true"
    MAX_TOKENS = int(os.getenv("MAX_TOKENS", "2000"))
    TEMPERATURE = float(os.getenv("TEMPERATURE", "0.2"))
    MODEL = os.getenv("MODEL", "mistral-large")
    BATCH_SIZE = int(os.getenv("BATCH_SIZE", "6"))
    GLOSSAIRE_PATH = os.getenv("GLOSSAIRE_PATH", "data\\glossaire.csv")
    MEMORY_PATH = os.getenv("MEMORY_PATH", "memory\\fascia_memory.json")

config = Config()
