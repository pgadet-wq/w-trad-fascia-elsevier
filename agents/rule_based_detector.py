# agents/rule_based_detector.py
import re
import os
from typing import List, Dict
from config import config

def load_glossary(glossary_path: str = None) -> Dict[str, List[str]]:
    """Charge un glossaire depuis un fichier CSV (format : EN,FR)."""
    if glossary_path is None:
        glossary_path = config.GLOSSAIRE_PATH

    if not os.path.exists(glossary_path):
        return {}

    glossary = {}
    with open(glossary_path, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            parts = line.split(',')
            if len(parts) >= 2:
                en = parts[0].strip()
                fr_terms = [t.strip() for t in parts[1:] if t.strip()]
                if en and fr_terms:
                    glossary[en] = fr_terms
    return glossary

CONSISTENCY_RULES = [
    {"label": "fascia / aponévrose", "canonical": "fascia", "variants": ["aponévrose"]},
    {"label": "SMFR", "canonical": "auto-libération myofasciale", "variants": [
        "auto-relâchement myofascial", "libération myofasciale auto-guidée",
        "libération myofasciale auto-dirigée", "relâchement myofascial auto-induit"
    ]},
    {"label": "foam rolling", "canonical": "roulement sur rouleau en mousse", "variants": [
        "roulement sur mousse", "massage par rouleau en mousse"
    ]},
    {"label": "trigger point", "canonical": "point gâchette", "variants": ["points trigger", "point trigger"]},
]

ANGLICISMS = [
    "stretching", "trigger point", "cross-links", "release", "loading",
    "compliance", "backache", "stroke", "drop jump", "peak torque"
]

def detect_terminology_issues(fr_text: str, glossary: Dict[str, List[str]]) -> List[Dict]:
    issues = []
    for en_term, fr_terms in glossary.items():
        if en_term.lower() in fr_text.lower():
            found = any(fr_term.lower() in fr_text.lower() for fr_term in fr_terms)
            if not found:
                issues.append({
                    "cat": "terminologie", "sev": "critique", "en": en_term,
                    "anchor": "", "fr": fr_terms[0],
                    "note": f"Terme EN '{en_term}' présent, mais rendu FR attendu '{fr_terms[0]}' introuvable.",
                    "src": "auto", "status": "pending", "apply": False
                })
    return issues

def detect_units(fr_text: str) -> List[Dict]:
    issues = []
    inch_matches = re.finditer(r'(\d+(?:[.,]\d+)?)\s*pouces?', fr_text)
    for match in inch_matches:
        inches = float(match.group(1).replace(',', '.'))
        cm = inches * 2.54
        context = fr_text[match.end():match.end() + 20]
        if f"({cm:.2f} cm" not in context and f"{cm:.2f} cm" not in context:
            issues.append({
                "cat": "unites", "sev": "important", "en": f"{inches} inches",
                "anchor": match.group(0), "fr": f"{inches} pouces ({cm:.2f} cm)",
                "note": f"Conversion manquante : {inches} pouces = {cm:.2f} cm.",
                "src": "auto", "status": "pending", "apply": True
            })
    return issues

def detect_corruptions(fr_text: str) -> List[Dict]:
    issues = []
    corruption_patterns = [
        (r"(?:de\s+)?l['’]\s+[e,](?=\s)", "Fragment « l' e » ou « l' , »"),
        (r"\bque\s+,", "« que , »"),
        (r"\btermes\s+ment\b", "Fragment « ment »"),
        (r"\b {2,}\b", "Espaces multiples"),
    ]
    for pattern, description in corruption_patterns:
        try:
            for match in re.finditer(pattern, fr_text):
                issues.append({
                    "cat": "corruptions", "sev": "important", "en": "corruption détectée (auto)",
                    "anchor": match.group(0).strip(), "fr": "",
                    "note": f"Auto-scan : {description}",
                    "src": "auto", "status": "pending", "apply": True
                })
        except re.error:
            continue
    return issues

def detect_consistency_issues(fr_text: str) -> List[Dict]:
    issues = []
    fr_text_lower = fr_text.lower()
    for rule in CONSISTENCY_RULES:
        canonical = rule['canonical']
        variants = rule['variants']
        canon_count = len(re.findall(re.escape(canonical), fr_text_lower, re.IGNORECASE))
        variant_counts = {v: len(re.findall(re.escape(v), fr_text_lower, re.IGNORECASE)) for v in variants}
        total_variants = sum(variant_counts.values())
        if canon_count > 0 and total_variants > 0:
            issues.append({
                "cat": "uniformiser", "sev": "moyen", "en": rule['label'],
                "note": f"Auto-scan : « {canonical} » {canon_count}× vs " + " · ".join(
                    [f"« {v} » {n}×" for v, n in variant_counts.items() if n > 0]
                ) + f". Uniformiser vers « {canonical} ».",
                "hl": [canonical] + variants,
                "src": "auto", "status": "pending", "apply": False
            })
    return issues

def detect_anglicisms(fr_text: str) -> List[Dict]:
    issues = []
    fr_text_lower = fr_text.lower()
    for word in ANGLICISMS:
        count = len(re.findall(re.escape(word), fr_text_lower, re.IGNORECASE))
        if count > 0:
            issues.append({
                "cat": "registre", "sev": "moyen",
                "en": f"anglicisme « {word} » (auto)",
                "note": f"Auto-scan : « {word} » présent {count}×.",
                "hl": [word],
                "src": "auto", "status": "pending", "apply": False
            })
    return issues

def detect_alignment_issues(en_paragraphs: List[str], fr_paragraphs: List[str]) -> List[Dict]:
    issues = []
    min_length = min(len(en_paragraphs), len(fr_paragraphs))
    for i in range(min_length):
        en = en_paragraphs[i]
        fr = fr_paragraphs[i]
        if not en or not fr:
            continue

        # Modalité
        en_modal_count = len(re.findall(r'\b(may|might|could|would|should)\b', en, re.IGNORECASE))
        fr_hedge_count = len(re.findall(r'\b(peut|pourrait|devrait|semble|para[îi]t)\b', fr, re.IGNORECASE))
        if en_modal_count > 0 and (fr_hedge_count == 0 or (en_modal_count - fr_hedge_count) >= 2):
            issues.append({
                "cat": "contresens", "sev": "moyen", "en": "modalité/atténuation (align.)",
                "para": i,
                "note": f"[§{i+1}] EN: {en_modal_count} modalités, FR: {fr_hedge_count} → nuance omise.",
                "src": "auto", "status": "pending", "apply": False
            })

        # Négation
        en_neg_count = len(re.findall(r'\b(not|no|never|cannot|without)\b|n\'t', en, re.IGNORECASE))
        fr_neg_count = len(re.findall(r'\b(ne|pas|jamais|aucun|sans)\b|n\'', fr, re.IGNORECASE))
        if en_neg_count > 0 and fr_neg_count == 0:
            issues.append({
                "cat": "contresens", "sev": "important", "en": "négation (align.)",
                "para": i,
                "note": f"[§{i+1}] Négation en EN, absente en FR.",
                "src": "auto", "status": "pending", "apply": False
            })

        # Chiffres
        en_numbers = re.findall(r'\d+(?:[.,]\d+)?', en)
        fr_numbers = re.findall(r'\d+(?:[.,]\d+)?', fr)
        missing_numbers = [n for n in en_numbers if n not in fr_numbers]
        if missing_numbers:
            issues.append({
                "cat": "contresens", "sev": "moyen", "en": "chiffre/renvoi (align.)",
                "para": i,
                "note": f"[§{i+1}] Chiffres manquants en FR : {', '.join(missing_numbers)}",
                "src": "auto", "status": "pending", "apply": False
            })
    return issues

def run_deterministic_detection(
    en_paragraphs: List[Dict],
    fr_paragraphs: List[Dict],
    glossary: Dict[str, List[str]] = None
) -> List[Dict]:
    if glossary is None:
        glossary = load_glossary()

    en_text = "\n".join([p['text'] for p in en_paragraphs])
    fr_text = "\n".join([p['text'] for p in fr_paragraphs])

    issues = []
    item_counter = 1  # Compteur pour générer des IDs uniques

    issues.extend([{**issue, 'id': f"AUTO-{item_counter:03d}"} for issue in detect_terminology_issues(fr_text, glossary)])
    item_counter += len(detect_terminology_issues(fr_text, glossary))

    new_issues = detect_units(fr_text)
    for issue in new_issues:
        issue['id'] = f"AUTO-{item_counter:03d}"
        item_counter += 1
    issues.extend(new_issues)

    new_issues = detect_corruptions(fr_text)
    for issue in new_issues:
        issue['id'] = f"AUTO-{item_counter:03d}"
        item_counter += 1
    issues.extend(new_issues)

    new_issues = detect_consistency_issues(fr_text)
    for issue in new_issues:
        issue['id'] = f"AUTO-{item_counter:03d}"
        item_counter += 1
    issues.extend(new_issues)

    new_issues = detect_anglicisms(fr_text)
    for issue in new_issues:
        issue['id'] = f"AUTO-{item_counter:03d}"
        item_counter += 1
    issues.extend(new_issues)

    new_issues = detect_alignment_issues(
        [p['text'] for p in en_paragraphs],
        [p['text'] for p in fr_paragraphs]
    )
    for issue in new_issues:
        issue['id'] = f"AUTO-{item_counter:03d}"
        item_counter += 1
    issues.extend(new_issues)

    return issues