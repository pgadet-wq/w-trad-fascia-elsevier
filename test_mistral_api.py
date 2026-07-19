# test_mistral_api.py
import requests
import json

import os
from dotenv import load_dotenv

load_dotenv()
api_key = os.getenv("MISTRAL_API_KEY", "")  # Clé lue depuis .env (sans préfixe "xMistral-")
url = "https://api.mistral.ai/v1/chat/completions"
headers = {
    "Content-Type": "application/json",
    "Authorization": f"Bearer {api_key}"
}
data = {
    "model": "mistral-large-latest",
    "messages": [{"role": "user", "content": "Bonjour"}],
    "max_tokens": 10
}

try:
    response = requests.post(url, headers=headers, json=data)
    print(f"Status Code: {response.status_code}")
    print(f"Response: {response.text[:200]}...")  # Affiche les 200 premiers caractères
except Exception as e:
    print(f"Erreur : {e}")