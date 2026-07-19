from agents.document_parser import parse_docx
from agents.rule_based_detector import run_deterministic_detection
from agents.project_memory import ProjectMemory

# Tester DocumentParser (nécessite un fichier test.docx dans data\en et data\fr)
try:
    en_paragraphs, _ = parse_docx("data\\en\\test.docx")
    fr_paragraphs, _ = parse_docx("data\\fr\\test.docx")
    print("✅ DocumentParser : OK")
    print(f"   - EN : {len(en_paragraphs)} paragraphes")
    print(f"   - FR : {len(fr_paragraphs)} paragraphes")
except Exception as e:
    print(f"❌ DocumentParser : {e}")

# Tester RuleBasedDetector
try:
    issues = run_deterministic_detection(en_paragraphs, fr_paragraphs)
    print(f"✅ RuleBasedDetector : {len(issues)} problèmes détectés")
except Exception as e:
    print(f"❌ RuleBasedDetector : {e}")

# Tester ProjectMemory
try:
    memory = ProjectMemory()
    test_items = [
        {
            "id": "TEST-001", "cat": "terminologie", "sev": "critique",
            "en": "fascia", "anchor": "aponévrose", "fr": "fascia",
            "note": "Test", "status": "validated", "apply": True
        }
    ]
    stats = memory.remember_corrections(test_items)
    print(f"✅ ProjectMemory : {stats}")
except Exception as e:
    print(f"❌ ProjectMemory : {e}")
