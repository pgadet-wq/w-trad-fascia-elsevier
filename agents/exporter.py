# agents/exporter.py
import json
import os
import re
import zipfile
from datetime import datetime
from io import BytesIO
from lxml import etree
from typing import List, Dict
from docx import Document

class Exporter:
    @staticmethod
    def apply_corrections_to_xml(fr_xml: str, corrections: List[Dict]) -> str:
        root = etree.fromstring(fr_xml)
        namespace = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
        for correction in corrections:
            anchor = correction['anchor']
            replacement = correction['fr']
            all_occurrences = correction.get('all', False)
            if not anchor:
                continue
            for p in root.findall('.//w:p', namespaces=namespace):
                text_elements = p.findall('.//w:t', namespaces=namespace)
                full_text = ''.join([t.text for t in text_elements if t.text])
                if anchor not in full_text:
                    continue
                new_text = full_text.replace(anchor, replacement, 1 if not all_occurrences else -1)
                for t in text_elements:
                    p.remove(t)
                new_t = etree.Element('w:t', nsmap=namespace)
                new_t.text = new_text
                p.append(new_t)
        return etree.tostring(root, encoding='unicode')

    @staticmethod
    def generate_corrected_docx(fr_docx_path: str, fr_xml: str, corrections: List[Dict]) -> bytes:
        corrected_xml = Exporter.apply_corrections_to_xml(fr_xml, corrections)
        with zipfile.ZipFile(fr_docx_path, 'r') as zip_ref:
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, 'w') as new_zip:
                for file in zip_ref.namelist():
                    if file == 'word/document.xml':
                        new_zip.writestr(file, corrected_xml)
                    else:
                        new_zip.writestr(file, zip_ref.read(file))
        return buffer.getvalue()

    @staticmethod
    def generate_report_html(items: List[Dict], en_file: str = "", fr_file: str = "") -> str:
        now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
        by_sev = Exporter.count_items_by_severity(items)
        categories = {
            "corruptions": "Corruptions textuelles",
            "contresens": "Contresens et erreurs de sens",
            "terminologie": "Terminologie fasciale et cohérence",
            "nomenclature": "Nomenclature anatomique (TA)",
            "registre": "Registre, anglicismes, sur-traduction",
            "unites": "Unités, chiffres, figures",
            "uniformiser": "Formes & notions à uniformiser",
            "arbitrage": "Décisions à arbitrer",
            "manuel": "Corrections manuelles"
        }

        # Début du HTML
        html = f"""<!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8">
            <title>Analyse de relecture EN → FR</title>
            <style>
                body {{ font-family: Georgia, 'Times New Roman', serif; color: #1c2530; margin: 32px; font-size: 12pt; line-height: 1.5; }}
                h1 {{ font-size: 18pt; color: #1F3864; border-bottom: 2px solid #1F3864; padding-bottom: 6px; }}
                h2 {{ font-size: 13.5pt; color: #2E5496; margin-top: 22px; border-bottom: 1px solid #cdd7e3; padding-bottom: 3px; }}
                .meta {{ color: #555; font-size: 10.5pt; margin-bottom: 8px; }}
                .sum span {{ display: inline-block; margin-right: 14px; font-size: 10.5pt; }}
                table {{ border-collapse: collapse; width: 100%; margin: 8px 0 18px; font-size: 10.5pt; }}
                th, td {{ border: 1px solid #cdd7e3; padding: 5px 7px; text-align: left; vertical-align: top; }}
                th {{ background: #eef2f7; }}
                .en {{ color: #37404d; font-style: italic; }}
                .cur {{ color: #8a3b3b; }}
                .cor {{ color: #1E8E4E; }}
                .sev {{ font-weight: 700; text-transform: uppercase; font-size: 9pt; }}
                .st {{ font-size: 9pt; color: #555; }}
            </style>
        </head>
        <body>
            <h1>Analyse de relecture comparative EN → FR</h1>
            <div class="meta">Fichier FR : {fr_file} · Fichier EN : {en_file} · Généré le {now}</div>
            <div class="sum">
                <b>{len(items)} items</b> —
                <span>bloquant : {by_sev['bloquant']}</span>
                <span>critique : {by_sev['critique']}</span>
                <span>important : {by_sev['important']}</span>
                <span>moyen : {by_sev['moyen']}</span>
                <span>faible : {by_sev['faible']}</span>
                <span>arbitrage : {by_sev['arbitrage']}</span>
            </div>
        """

        # Ajout des sections par catégorie
        for cat, label in categories.items():
            cat_items = [i for i in items if i['cat'] == cat]
            if not cat_items:
                continue

            html += f'    <h2>{label} ({len(cat_items)})</h2>\n'
            html += '    <table>\n'
            html += '        <tr><th style="width:16%">Réf. / Sévérité</th><th style="width:26%">Source EN</th><th style="width:26%">FR actuel</th><th style="width:26%">Correction / Décision</th></tr>\n'

            for item in cat_items:
                # Correction des f-strings imbriquées
                cor = item['fr'] if item['cat'] != 'arbitrage' else (item.get('chosen', item.get('reco', '')))
                cur = item.get('anchor', '') or (f"(§{item.get('para', 0)+1})" if item.get('para') is not None else "—")
                note = item.get('note', '')

                # Construction des parties HTML séparément
                sev_span = f'<span class="sev">{item["sev"]}</span>'
                src_status_span = f'<span class="st">{item["src"]} · {item["status"]}</span>'
                note_span = f'<span class="st">{note}</span>' if note else ""

                # Assemblage final
                html += f'        <tr><td><b>{item["id"]}</b><br>{sev_span}<br>{src_status_span}</td>'
                html += f'<td class="en">{item["en"]}</td><td class="cur">{cur}</td>'
                html += f'<td class="cor">{cor}'
                if note:
                    html += f'<br>{note_span}'
                html += '</td></tr>\n'

            html += '    </table>\n'

        html += "</body></html>"
        return html

    @staticmethod
    def generate_json_report(items: List[Dict], en_file: str = "", fr_file: str = "") -> str:
        report = {
            "meta": {
                "fr": fr_file,
                "en": en_file,
                "date": datetime.now().isoformat()
            },
            "items": items
        }
        return json.dumps(report, indent=2, ensure_ascii=False)

    @staticmethod
    def count_items_by_severity(items: List[Dict]) -> Dict[str, int]:
        counts = {s: 0 for s in ["bloquant", "critique", "important", "moyen", "faible", "arbitrage"]}
        for item in items:
            sev = item.get('sev', 'moyen')
            if sev in counts:
                counts[sev] += 1
        return counts

    @staticmethod
    def split_sentences(text: str) -> List[str]:
        if not text:
            return []
        abbr = ["et al.", "cf.", "Fig.", "vs.", "Dr.", "Pr.", "pp.", "p.", "éd.", "ed.", "i.e.", "e.g.", "no.", "réf.", "vol."]
        for a in abbr:
            text = text.replace(a, a.replace('.', '<ABBR>'))
        sentences = []
        current = []
        for char in text:
            current.append(char)
            if char in '.!?':
                if '<ABBR>' in ''.join(current[-10:]):
                    continue
                sentences.append(''.join(current).strip())
                current = []
        if current:
            sentences.append(''.join(current).strip())
        for a in abbr:
            for i in range(len(sentences)):
                sentences[i] = sentences[i].replace('<ABBR>', '.')
        return sentences

    @staticmethod
    def generate_tmx(en_paragraphs: List[Dict], fr_paragraphs: List[Dict]) -> str:
        now = datetime.now().strftime("%Y%m%dT%H%M%SZ")
        tmx = f'<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4">\n'
        tmx += f'  <header creationtool="Atelier de relecture" creationtoolversion="1.0" datatype="PlainText" segtype="sentence" adminlang="fr-FR" srclang="en" creationdate="{now}"/>\n'
        tmx += '  <body>\n'

        min_length = min(len(en_paragraphs), len(fr_paragraphs))
        for i in range(min_length):
            en = en_paragraphs[i].get('text', '').strip()
            fr = fr_paragraphs[i].get('text', '').strip()
            if not en or not fr:
                continue

            en_sentences = Exporter.split_sentences(en)
            fr_sentences = Exporter.split_sentences(fr)

            if len(en_sentences) == len(fr_sentences) and len(en_sentences) > 1:
                for es, fs in zip(en_sentences, fr_sentences):
                    if es and fs:
                        tmx += f'    <tu>\n      <tuv xml:lang="en"><seg>{Exporter._escape_xml(es)}</seg></tuv>\n'
                        tmx += f'      <tuv xml:lang="fr"><seg>{Exporter._escape_xml(fs)}</seg></tuv>\n'
                        tmx += '    </tu>\n'
            else:
                tmx += f'    <tu>\n      <tuv xml:lang="en"><seg>{Exporter._escape_xml(en)}</seg></tuv>\n'
                tmx += f'      <tuv xml:lang="fr"><seg>{Exporter._escape_xml(fr)}</seg></tuv>\n'
                tmx += '    </tu>\n'

        tmx += '  </body>\n</tmx>\n'
        return tmx

    @staticmethod
    def _escape_xml(text: str) -> str:
        return text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')

    @staticmethod
    def generate_glossary_csv(items: List[Dict], glossary: Dict[str, List[str]]) -> str:
        output = ["en,fr"]
        for en, fr_list in glossary.items():
            for fr in fr_list:
                output.append(f'"{en}","{fr}"')
        for item in items:
            if item['cat'] == 'arbitrage' and item.get('chosen'):
                en = item['en'].replace(' (KEY POINT)', '').replace(' (heading)', '').strip()
                fr = item['chosen'].strip()
                output.append(f'"{en}","{fr}"')
        return '\n'.join(output)

    @staticmethod
    def save_report(html: str, output_path: str):
        os.makedirs(os.path.dirname(output_path) or '.', exist_ok=True)
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(html)

    @staticmethod
    def save_json(json_str: str, output_path: str):
        os.makedirs(os.path.dirname(output_path) or '.', exist_ok=True)
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(json_str)

    @staticmethod
    def save_docx(docx_bytes: bytes, output_path: str):
        os.makedirs(os.path.dirname(output_path) or '.', exist_ok=True)
        with open(output_path, 'wb') as f:
            f.write(docx_bytes)

    @staticmethod
    def save_tmx(tmx_str: str, output_path: str):
        os.makedirs(os.path.dirname(output_path) or '.', exist_ok=True)
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(tmx_str)

    @staticmethod
    def save_csv(csv_str: str, output_path: str):
        os.makedirs(os.path.dirname(output_path) or '.', exist_ok=True)
        with open(output_path, 'w', encoding='utf-8') as f:
            f.write(csv_str)