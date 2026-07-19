import zipfile
from lxml import etree
from typing import List, Dict, Tuple
from docx import Document
import os

def parse_docx(file_path: str) -> Tuple[List[Dict], str]:
    """
    Parse un fichier DOCX et extrait les paragraphes + le XML brut.
    """
    doc = Document(file_path)
    paragraphs = []
    for para in doc.paragraphs:
        paragraphs.append({
            'text': para.text,
            'style': para.style.name if para.style else ''
        })

    with zipfile.ZipFile(file_path, 'r') as zip_ref:
        with zip_ref.open('word/document.xml') as f:
            xml_content = f.read().decode('utf-8')

    return paragraphs, xml_content

def extract_paragraphs_from_xml(xml_content: str) -> List[Dict]:
    """
    Extraire les paragraphes depuis le XML brut.
    """
    root = etree.fromstring(xml_content)
    namespace = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
    paragraphs = []

    for p in root.findall('.//w:p', namespaces=namespace):
        text_elements = p.findall('.//w:t', namespaces=namespace)
        text = ''.join([t.text for t in text_elements if t.text])

        style = p.find('.//w:pStyle', namespaces=namespace)
        style_val = style.get('w:val', '') if style is not None else ''

        paragraphs.append({'text': text, 'style': style_val})

    return paragraphs
