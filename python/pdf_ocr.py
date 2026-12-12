#!/usr/bin/env python3
"""
PDF OCR service using OpenAI Vision API to extract load data from PDF files.
"""

import os
import json
import re
from datetime import datetime
from pdf2image import convert_from_path
from openai import OpenAI
from typing import Dict, Optional, List, Tuple

from ai_helpers import openai_responses_create_with_retry
import base64
from io import BytesIO
import pdfplumber
from pathlib import Path

# Initialize OpenAI client (longer timeout for vision + structured output)
_OPENAI_TIMEOUT = float(os.getenv("OPENAI_TIMEOUT_SECONDS", "120"))
client = OpenAI(
    api_key=os.getenv("OPENAI_API_KEY"),
    timeout=_OPENAI_TIMEOUT,
)

_MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?"
_DATE_TOKEN = (
    r"(?P<date>"
    r"\d{4}-\d{2}-\d{2}"
    r"|\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{2,4}"
    rf"|{_MONTH}\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+\d{{2,4}}"
    rf"|\d{{1,2}}(?:st|nd|rd|th)?\s*[-\s]\s*{_MONTH}[,\-\s]*\d{{2,4}}"
    r")"
)

_DATE_FORMATS = (
    "%Y-%m-%d",
    "%m/%d/%Y",
    "%m/%d/%y",
    "%m-%d-%Y",
    "%m-%d-%y",
    "%Y/%m/%d",
    "%m.%d.%Y",
    "%m.%d.%y",
    "%b %d %Y",
    "%B %d %Y",
    "%b %d, %Y",
    "%B %d, %Y",
    "%b %d %y",
    "%B %d %y",
    "%b %d, %y",
    "%B %d, %y",
    "%d %b %Y",
    "%d %B %Y",
    "%d %b %y",
    "%d %B %y",
    "%d-%b-%Y",
    "%d-%b-%y",
    "%d-%B-%Y",
    "%d-%B-%y",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%m/%d/%Y %H:%M",
    "%m/%d/%Y %I:%M %p",
    "%m/%d/%y %H:%M",
)

_HEADER_DATE = re.compile(
    r"(?:print(?:ed)?|fax(?:ed)?|invoice\s+date|confirmation\s+date|issue\s+date|\bpage\b)",
    re.IGNORECASE,
)


def normalize_date_to_iso(value) -> Optional[str]:
    """Parse many common date shapes into YYYY-MM-DD. Returns None if unknown."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, dict):
        for key in ("date", "pickup_date", "delivery_date", "value"):
            if key in value:
                parsed = normalize_date_to_iso(value.get(key))
                if parsed:
                    return parsed
        return None

    text = str(value).strip()
    if not text or text.upper() in ("NOT_FOUND", "NONE", "NULL", "N/A", "NA"):
        return None

    match = re.search(_DATE_TOKEN, text, re.IGNORECASE)
    candidate = match.group("date") if match else text
    candidate = re.sub(r"(\d)(?:st|nd|rd|th)\b", r"\1", candidate, flags=re.IGNORECASE)
    candidate = re.sub(r"\s*([/\-.])\s*", r"\1", candidate)
    candidate = re.sub(r"\s+", " ", candidate).strip().replace(".", " ")
    # "10.28.2026" became "10 28 2026" above only when dots were date separators.
    # Month names keep their spaces. Rebuild numeric dates that lost their slashes.
    numeric = re.fullmatch(r"(\d{1,2}) (\d{1,2}) (\d{2,4})", candidate)
    if numeric:
        candidate = f"{numeric.group(1)}/{numeric.group(2)}/{numeric.group(3)}"
    iso_numeric = re.fullmatch(r"(\d{4}) (\d{2}) (\d{2})", candidate)
    if iso_numeric:
        candidate = f"{iso_numeric.group(1)}-{iso_numeric.group(2)}-{iso_numeric.group(3)}"

    for fmt in _DATE_FORMATS:
        try:
            dt = datetime.strptime(candidate, fmt)
            if dt.year < 100:
                dt = dt.replace(year=2000 + dt.year)
            if 2000 <= dt.year <= 2100:
                return dt.strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


_PICKUP_LABEL = re.compile(
    r"\b(?:pick[\s-]*up|p/u|pu|ship(?:per)?(?:\s+date)?|origin)\b",
    re.IGNORECASE,
)
_DELIVERY_LABEL = re.compile(
    r"\b(?:delivery|deliver|del\b|d/l|drop(?:\s*off)?|consignee|destination)\b",
    re.IGNORECASE,
)


def _append_warning(data: Dict, message: str) -> None:
    warnings = data.get("warnings")
    if not isinstance(warnings, list):
        warnings = []
        data["warnings"] = warnings
    warnings.append(message)


def _yearless_date(chunk: str) -> Optional[str]:
    """Month/day with no year, used only next to a pickup or delivery label."""
    match = re.search(
        rf"\b(?:(?P<mon>{_MONTH})\s+(?P<day>\d{{1,2}})|(?P<month>\d{{1,2}})\s*[/\-]\s*(?P<day2>\d{{1,2}}))\b"
        r"(?!\s*[/\-]\s*\d)",
        chunk,
        re.IGNORECASE,
    )
    if not match:
        return None
    year = datetime.now().year
    if match.group("mon"):
        candidate = f"{match.group('mon')} {match.group('day')} {year}"
    else:
        candidate = f"{match.group('month')}/{match.group('day2')}/{year}"
    return normalize_date_to_iso(candidate)


def _date_near_label(text: str, match: re.Match) -> Optional[str]:
    """Prefer a date after the label; fall back to a short window before it."""
    after = text[match.end():match.end() + 500]
    before = text[max(0, match.start() - 80):match.start()]
    for chunk in (after, before):
        found = re.search(_DATE_TOKEN, chunk, re.IGNORECASE)
        if found:
            iso = normalize_date_to_iso(found.group("date"))
            if iso:
                return iso
        iso = _yearless_date(chunk)
        if iso:
            return iso
    return None


def _iter_iso_dates(text: str):
    """Dates in reading order, skipping print/fax/invoice header dates."""
    if not text:
        return
    for match in re.finditer(_DATE_TOKEN, text, re.IGNORECASE):
        prefix = text[max(0, match.start() - 24):match.start()]
        if "\n" in prefix:
            prefix = prefix.rsplit("\n", 1)[-1]
        if _HEADER_DATE.search(prefix):
            continue
        iso = normalize_date_to_iso(match.group("date"))
        if iso:
            yield iso


def extract_dates_from_text(text: str) -> Tuple[Optional[str], Optional[str]]:
    """Best-effort pickup/delivery dates from labeled rate-con text."""
    if not text:
        return None, None

    def labeled_dates(pattern):
        hits = []
        for match in pattern.finditer(text):
            tail = text[match.end():match.end() + 16].lower().lstrip()
            if tail.startswith("and "):
                continue
            iso = _date_near_label(text, match)
            if iso:
                hits.append(iso)
        return hits

    pickup_hits = labeled_dates(_PICKUP_LABEL)
    delivery_hits = labeled_dates(_DELIVERY_LABEL)
    pickup = pickup_hits[0] if pickup_hits else None
    delivery = delivery_hits[-1] if delivery_hits else None

    # Column headers often sit on one line, so the first date after "Delivery"
    # is still the pickup date. If both labels resolved to the same day, take
    # the next different date in the document as delivery.
    if pickup and delivery == pickup:
        later = [iso for iso in _iter_iso_dates(text) if iso != pickup]
        if later:
            delivery = later[-1]

    if not pickup or not delivery:
        found = []
        for iso in _iter_iso_dates(text):
            if iso not in found:
                found.append(iso)
        if not pickup and found:
            pickup = found[0]
        if not delivery and len(found) >= 2:
            delivery = found[-1] if found[-1] != pickup else None
        elif not delivery and pickup and len(found) == 1:
            delivery = None

    return pickup, delivery


_STATE_BY_NAME = {
    "AL": "AL", "AK": "AK", "AZ": "AZ", "AR": "AR", "CA": "CA", "CO": "CO", "CT": "CT",
    "DE": "DE", "FL": "FL", "GA": "GA", "HI": "HI", "ID": "ID", "IL": "IL", "IN": "IN",
    "IA": "IA", "KS": "KS", "KY": "KY", "LA": "LA", "ME": "ME", "MD": "MD", "MA": "MA",
    "MI": "MI", "MN": "MN", "MS": "MS", "MO": "MO", "MT": "MT", "NE": "NE", "NV": "NV",
    "NH": "NH", "NJ": "NJ", "NM": "NM", "NY": "NY", "NC": "NC", "ND": "ND", "OH": "OH",
    "OK": "OK", "OR": "OR", "PA": "PA", "RI": "RI", "SC": "SC", "SD": "SD", "TN": "TN",
    "TX": "TX", "UT": "UT", "VT": "VT", "VA": "VA", "WA": "WA", "WV": "WV", "WI": "WI",
    "WY": "WY", "DC": "DC",
    "ALABAMA": "AL", "ALASKA": "AK", "ARIZONA": "AZ", "ARKANSAS": "AR", "CALIFORNIA": "CA",
    "COLORADO": "CO", "CONNECTICUT": "CT", "DELAWARE": "DE", "FLORIDA": "FL", "GEORGIA": "GA",
    "HAWAII": "HI", "IDAHO": "ID", "ILLINOIS": "IL", "INDIANA": "IN", "IOWA": "IA",
    "KANSAS": "KS", "KENTUCKY": "KY", "LOUISIANA": "LA", "MAINE": "ME", "MARYLAND": "MD",
    "MASSACHUSETTS": "MA", "MICHIGAN": "MI", "MINNESOTA": "MN", "MISSISSIPPI": "MS",
    "MISSOURI": "MO", "MONTANA": "MT", "NEBRASKA": "NE", "NEVADA": "NV", "NEWHAMPSHIRE": "NH",
    "NEWJERSEY": "NJ", "NEWMEXICO": "NM", "NEWYORK": "NY", "NORTHCAROLINA": "NC",
    "NORTHDAKOTA": "ND", "OHIO": "OH", "OKLAHOMA": "OK", "OREGON": "OR", "PENNSYLVANIA": "PA",
    "RHODEISLAND": "RI", "SOUTHCAROLINA": "SC", "SOUTHDAKOTA": "SD", "TENNESSEE": "TN",
    "TEXAS": "TX", "UTAH": "UT", "VERMONT": "VT", "VIRGINIA": "VA", "WASHINGTON": "WA",
    "WESTVIRGINIA": "WV", "WISCONSIN": "WI", "WYOMING": "WY", "DISTRICTOFCOLUMBIA": "DC",
    "AB": "AB", "BC": "BC", "MB": "MB", "NB": "NB", "NL": "NL", "NS": "NS", "NT": "NT",
    "NU": "NU", "ON": "ON", "PE": "PE", "QC": "QC", "SK": "SK", "YT": "YT",
    "ALBERTA": "AB", "BRITISHCOLUMBIA": "BC", "MANITOBA": "MB", "NEWBRUNSWICK": "NB",
    "NEWFOUNDLAND": "NL", "NOVASCOTIA": "NS", "NORTHWESTTERRITORIES": "NT", "NUNAVUT": "NU",
    "ONTARIO": "ON", "PRINCEEDWARDISLAND": "PE", "QUEBEC": "QC", "SASKATCHEWAN": "SK",
    "YUKON": "YT",
}
_CITY_STATE_RE = re.compile(
    r"\b(?P<city>[A-Za-z][A-Za-z.'-]*(?:[ \t]+[A-Za-z][A-Za-z.'-]*){0,3}),[ \t]+(?P<state>[A-Za-z]{2,20})\b"
)
_CITY_STATE_NOCOMMA_RE = re.compile(
    r"\b(?P<city>[A-Za-z][A-Za-z.'-]*(?:[ \t]+[A-Za-z][A-Za-z.'-]*){0,3})[ \t]+(?P<state>[A-Z]{2})\b"
)
_CITY_STOPWORDS = {
    "pickup", "delivery", "date", "shipper", "consignee", "origin", "destination",
    "rate", "load", "carrier", "driver", "street", "suite", "box", "appt",
}


def _blank_place(value) -> bool:
    if value is None:
        return True
    text = str(value).strip()
    return text == "" or text.upper() in ("NOT_FOUND", "NONE", "NULL", "N/A", "NA")


def _normalize_state(value: str) -> Optional[str]:
    key = re.sub(r"[^A-Za-z]", "", value or "").upper()
    return _STATE_BY_NAME.get(key)


def _city_state_in(chunk: str) -> Optional[Tuple[str, str]]:
    """Earliest City, ST or City ST in the chunk."""
    if not chunk:
        return None
    best = None
    best_pos = None
    for regex in (_CITY_STATE_RE, _CITY_STATE_NOCOMMA_RE):
        for match in regex.finditer(chunk):
            state = _normalize_state(match.group("state"))
            city = re.sub(r"\s+", " ", match.group("city")).strip(" ,.-")
            if not state or not city or city.lower() in _CITY_STOPWORDS:
                continue
            if best_pos is None or match.start() < best_pos:
                best = (city, state)
                best_pos = match.start()
            break
    return best


def _locations_near(text: str, pattern: re.Pattern) -> List[Tuple[str, str]]:
    hits = []
    for match in pattern.finditer(text):
        tail = text[match.end():match.end() + 16].lower().lstrip()
        if tail.startswith("and "):
            continue
        found = _city_state_in(text[match.end():match.end() + 400])
        if found:
            hits.append(found)
    return hits


def extract_locations_from_text(text: str) -> Tuple[Optional[Tuple[str, str]], Optional[Tuple[str, str]]]:
    """First pickup city/state and last delivery city/state from labeled text."""
    if not text:
        return None, None
    pickup_hits = _locations_near(text, _PICKUP_LABEL)
    delivery_hits = _locations_near(text, _DELIVERY_LABEL)
    return (
        pickup_hits[0] if pickup_hits else None,
        delivery_hits[-1] if delivery_hits else None,
    )


def fill_missing_locations(data: Dict, raw_text: Optional[str] = None) -> Dict:
    """Fill blank city/state from the document and flag review if any stay blank."""
    if not data:
        return data

    for key in ("pickup_city", "pickup_state", "delivery_city", "delivery_state"):
        if _blank_place(data.get(key)):
            data[key] = None

    missing = not all(data.get(key) for key in ("pickup_city", "pickup_state", "delivery_city", "delivery_state"))
    if missing and raw_text:
        pickup, delivery = extract_locations_from_text(raw_text)
        if pickup and not data.get("pickup_city"):
            data["pickup_city"], data["pickup_state"] = pickup
            _append_warning(data, "pickup location filled from document text")
        if delivery and not data.get("delivery_city"):
            data["delivery_city"], data["delivery_state"] = delivery
            _append_warning(data, "delivery location filled from document text")

    if not all(data.get(key) for key in ("pickup_city", "pickup_state", "delivery_city", "delivery_state")):
        data["needs_review"] = True
        _append_warning(data, "pickup or delivery city/state missing")
    return data


def fill_missing_dates(data: Dict, raw_text: Optional[str] = None) -> Dict:
    """Normalize dates and salvage missing ones from labeled document text."""
    if not data:
        return data

    data["pickup_date"] = normalize_date_to_iso(data.get("pickup_date"))
    data["delivery_date"] = normalize_date_to_iso(data.get("delivery_date"))

    if (not data.get("pickup_date") or not data.get("delivery_date")) and raw_text:
        text_pickup, text_delivery = extract_dates_from_text(raw_text)
        if not data.get("pickup_date") and text_pickup:
            data["pickup_date"] = text_pickup
            data["needs_review"] = True
            _append_warning(data, "pickup_date filled from document text")
        if not data.get("delivery_date") and text_delivery:
            data["delivery_date"] = text_delivery
            data["needs_review"] = True
            _append_warning(data, "delivery_date filled from document text")

    return fill_missing_locations(data, raw_text)


def infer_missing_stop_date(data: Optional[Dict]) -> Optional[Dict]:
    """Last resort: if only one stop date was found, copy it and flag review."""
    if not data:
        return data
    if data.get("pickup_date") and not data.get("delivery_date"):
        data["delivery_date"] = data["pickup_date"]
        data["needs_review"] = True
        _append_warning(data, "delivery_date missing; used pickup_date (needs review)")
    elif data.get("delivery_date") and not data.get("pickup_date"):
        data["pickup_date"] = data["delivery_date"]
        data["needs_review"] = True
        _append_warning(data, "pickup_date missing; used delivery_date (needs review)")
    return data


# JSON Schema for structured output
RATE_CON_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["carrier", "load_number", "pickup", "delivery", "rate_total", "needs_review", "warnings"],
    "properties": {
        "carrier": {"type": ["string", "null"]},
        "load_number": {"type": ["string", "null"]},
        "pickup": {
            "type": "object",
            "additionalProperties": False,
            "required": ["city", "state", "date"],
            "properties": {
                "city": {"type": ["string", "null"]},
                "state": {"type": ["string", "null"]},
                "date": {"type": ["string", "null"], "description": "YYYY-MM-DD"}
            }
        },
        "delivery": {
            "type": "object",
            "additionalProperties": False,
            "required": ["city", "state", "date"],
            "properties": {
                "city": {"type": ["string", "null"]},
                "state": {"type": ["string", "null"]},
                "date": {"type": ["string", "null"], "description": "YYYY-MM-DD"}
            }
        },
        "rate_total": {"type": ["number", "null"]},
        "needs_review": {"type": "boolean"},
        "warnings": {"type": "array", "items": {"type": "string"}}
    }
}

def extract_json_from_response(response):
    """
    Extract a JSON object from an OpenAI Responses API response.
    Supports typed SDK objects and dict-like payloads, including non-output_text blocks.
    """
    def _get(obj, key, default=None):
        if obj is None:
            return default
        if isinstance(obj, dict):
            return obj.get(key, default)
        return getattr(obj, key, default)

    def _extract_json_from_text(text_value):
        if not text_value or not isinstance(text_value, str):
            return None
        candidate = text_value.strip()
        start = candidate.find("{")
        end = candidate.rfind("}")
        if start == -1 or end == -1 or end <= start:
            return None
        try:
            return json.loads(candidate[start:end + 1])
        except Exception:
            return None

    # 0) If the SDK successfully parsed structured output, trust it.
    parsed = _get(response, "output_parsed")
    if parsed:
        return parsed

    # 1) Some responses include top-level output_text.
    direct_text = _get(response, "output_text")
    parsed_from_direct_text = _extract_json_from_text(direct_text)
    if parsed_from_direct_text is not None:
        return parsed_from_direct_text

    # 2) Walk output items/content and collect any text-like content.
    texts = []
    saw_refusal_only_candidate = False
    output_items = _get(response, "output", []) or []
    for item in output_items:
        item_type = _get(item, "type")

        # Item-level text
        item_text = _get(item, "text")
        if isinstance(item_text, str) and item_text.strip():
            texts.append(item_text)

        # Content blocks under message/output entries
        content_blocks = _get(item, "content", []) or []
        refusal_blocks = 0
        non_refusal_blocks = 0
        for block in content_blocks:
            block_type = _get(block, "type")
            # Common text blocks seen in Responses API variants
            if block_type in ("output_text", "text", "refusal", "error"):
                if block_type == "refusal":
                    refusal_blocks += 1
                else:
                    non_refusal_blocks += 1
                block_text = _get(block, "text") or _get(block, "refusal") or _get(block, "message")
                if isinstance(block_text, str) and block_text.strip():
                    texts.append(block_text)

        if refusal_blocks and not non_refusal_blocks and not item_text:
            saw_refusal_only_candidate = True

        # Some errors are represented at item level
        if item_type == "error":
            err_msg = _get(item, "message")
            if isinstance(err_msg, str) and err_msg.strip():
                texts.append(err_msg)
        if item_type == "refusal":
            saw_refusal_only_candidate = True

    combined = "\n".join(texts).strip()
    if not combined:
        if saw_refusal_only_candidate:
            print("OpenAI returned a policy refusal or empty output; no JSON to parse.")
        return None

    parsed = _extract_json_from_text(combined)
    if parsed is None and saw_refusal_only_candidate:
        print("OpenAI output included a refusal or non-JSON response; treating as extraction failure.")
    return parsed




def pdf_to_images(pdf_path: str) -> List:
    """
    Convert PDF pages to images.
    
    Args:
        pdf_path: Path to the PDF file
        
    Returns:
        List of PIL Image objects
    """
    try:
        images = convert_from_path(pdf_path)
        return images
    except Exception as e:
        raise Exception(f"Error converting PDF to images: {str(e)}")


def image_to_base64(image) -> str:
    """
    Convert PIL Image to base64 string.
    
    Args:
        image: PIL Image object
        
    Returns:
        Base64 encoded string
    """
    buffered = BytesIO()
    image.save(buffered, format="PNG")
    img_str = base64.b64encode(buffered.getvalue()).decode()
    return img_str


def extract_text_from_pdf(pdf_path: str) -> Optional[str]:
    """
    Extract text from a PDF file.
    
    Args:
        pdf_path: Path to the PDF file
        
    Returns:
        Extracted text as string, or None if extraction fails
    """
    try:
        text_content = []
        with pdfplumber.open(pdf_path) as pdf:
            # Extract text from all pages
            for page in pdf.pages:
                text = page.extract_text()
                if text:
                    text_content.append(text)
        
        if text_content:
            return "\n".join(text_content)
        return None
    except Exception as e:
        print(f"Error extracting text from PDF: {str(e)}")
        return None


def is_text_based_pdf(text: str) -> bool:
    """
    Determine if a PDF is text-based by checking if we got meaningful text.
    
    Args:
        text: Extracted text from PDF
        
    Returns:
        True if PDF appears to be text-based, False otherwise
    """
    if not text:
        return False
    
    # Check if we have a reasonable amount of text (at least 100 characters)
    # and it contains some recognizable patterns
    if len(text.strip()) < 100:
        return False
    
    # Check for common invoice/load document keywords
    keywords = ['load', 'carrier', 'pickup', 'delivery', 'date', 'rate', 'confirmation', 
                'invoice', 'number', 'pay', 'amount', 'city', 'state']
    text_lower = text.lower()
    keyword_count = sum(1 for keyword in keywords if keyword in text_lower)
    
    # If we found at least 3 keywords, it's likely text-based
    return keyword_count >= 3


def get_safe_default() -> Dict:
    """
    Return a safe default object with needs_review = true when structured output fails.
    
    Returns:
        Dictionary in legacy format with all fields set to None and needs_review = True
    """
    return {
        "carrier_name": None,
        "load_number": None,
        "pickup_date": None,
        "delivery_date": None,
        "pickup_city": None,
        "pickup_state": None,
        "delivery_city": None,
        "delivery_state": None,
        "carrier_pay": None,
        "needs_review": True,
        "warnings": ["Structured output failed"]
    }


def get_safe_default_ai_failure(reason: str, detail: str = "") -> Dict:
    """
    Same as get_safe_default but with explicit AI timeout / API error / refusal messaging
    for operators and the review queue.
    """
    out = get_safe_default()
    warnings = [f"AI extraction failed: {reason}"]
    if detail:
        warnings.append(str(detail)[:500])
    out["warnings"] = warnings
    return out


def is_extraction_failed(data: Dict) -> bool:
    """
    Check if extraction failed - meaning we got a safe default or insufficient data.
    
    Args:
        data: Extracted data in legacy format
        
    Returns:
        True if extraction failed, False if we have useful data
    """
    if not data:
        return True

    # Dates alone are not enough. A text-only salvage can fill dates and cities
    # while the model call failed, which drops the load number and rate.
    def present(value) -> bool:
        return value not in (None, "", "NOT_FOUND")

    def has_pay(value) -> bool:
        if not present(value):
            return False
        try:
            return float(value) > 0
        except (TypeError, ValueError):
            return False

    return not (
        present(data.get("pickup_date"))
        and present(data.get("delivery_date"))
        and present(data.get("load_number"))
        and has_pay(data.get("carrier_pay"))
    )


def _gemini_json_to_legacy(extracted_json: Dict, warnings_prefix: str) -> Dict:
    """
    Convert Gemini extracted JSON (from gemini_extract_key_fields.py) into our legacy dict.
    """
    def parse_location(loc_str: str) -> tuple:
        """Parse 'City, State' into (city, state)"""
        if not loc_str or loc_str == "NOT_FOUND":
            return (None, None)
        try:
            parts = loc_str.split(",")
            if len(parts) >= 2:
                city = parts[0].strip()
                state = parts[1].strip()
                return (city, state)
        except Exception:
            pass
        return (None, None)

    origin_city, origin_state = parse_location(extracted_json.get("origin", "NOT_FOUND"))
    dest_city, dest_state = parse_location(extracted_json.get("destination", "NOT_FOUND"))

    legacy_data = {
        "carrier_name": extracted_json.get("company_name") if extracted_json.get("company_name") != "NOT_FOUND" else None,
        "driver_name": extracted_json.get("driver_name") if extracted_json.get("driver_name") != "NOT_FOUND" else None,
        "load_number": extracted_json.get("reference_number") if extracted_json.get("reference_number") != "NOT_FOUND" else None,
        "carrier_pay": extracted_json.get("amount") if extracted_json.get("amount") != "NOT_FOUND" else None,
        "pickup_date": normalize_date_to_iso(extracted_json.get("pickup_date")),
        "delivery_date": normalize_date_to_iso(extracted_json.get("delivery_date")),
        "pickup_city": origin_city,
        "pickup_state": origin_state,
        "delivery_city": dest_city,
        "delivery_state": dest_state,
        "needs_review": False,
        "warnings": [warnings_prefix],
    }
    return legacy_data


def extract_with_gemini(raw_text: str) -> Optional[Dict]:
    """
    Fallback: Use python/gemini_extract_key_fields.py to extract structured fields from raw_text.
    """
    try:
        import gemini_extract_key_fields as gekf

        model = gekf.setup_gemini()
        if not model:
            return None

        extracted = gekf.extract_data_with_gemini(model, raw_text)
        if not extracted or not isinstance(extracted, dict):
            return None

        return _gemini_json_to_legacy(extracted, "Extracted using gemini_extract_key_fields fallback")

    except ImportError as e:
        print(f"Gemini fallback import error: {e}")
        return None
    except Exception as e:
        print(f"Error in Gemini fallback: {e}")
        import traceback
        traceback.print_exc()
        return None


def extract_with_google_vision(pdf_path: str) -> Optional[Dict]:
    """
    Fallback 1: Use python/google_vision_pipeline.py to OCR the PDF (Google Vision),
    then python/gemini_extract_key_fields.py to extract fields from the OCR text.
    
    Args:
        pdf_path: Path to PDF file
        
    Returns:
        Dictionary in legacy format, or None if extraction fails
    """
    try:
        from pathlib import Path
        from google.cloud import vision
        import google_vision_pipeline as gvp

        # If GOOGLE_APPLICATION_CREDENTIALS isn't set, auto-detect a key in ./keys/
        # (compose mounts ./python -> /app, so keys usually live at /app/keys/*.json)
        if not os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
            keys_dir = Path(__file__).parent / "keys"
            if keys_dir.exists():
                json_files = sorted(keys_dir.glob("*.json"))
                if json_files:
                    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(json_files[0])
                    print(f"Using Google credentials from: {os.environ['GOOGLE_APPLICATION_CREDENTIALS']}")

        client = vision.ImageAnnotatorClient()
        raw_text = gvp.process_pdf_with_vision(Path(pdf_path), client)
        if not raw_text or not raw_text.strip():
            return None

        legacy = extract_with_gemini(raw_text)
        if legacy and isinstance(legacy, dict):
            # annotate source
            legacy.setdefault("warnings", [])
            legacy["warnings"].append("OCR_text_source=google_vision_pipeline")
        return legacy

    except ImportError as e:
        print(f"Google Vision fallback import error: {e}")
        return None
    except Exception as e:
        print(f"Error in Google Vision + Gemini fallback: {e}")
        import traceback
        traceback.print_exc()
        return None


def convert_to_legacy_format(data: Dict) -> Dict:
    """
    Convert the new schema format to the legacy format expected by the rest of the system.
    
    Args:
        data: Data in new schema format (carrier, load_number, pickup, delivery, rate_total, etc.)
        
    Returns:
        Dictionary in legacy format (carrier_name, driver_name, load_number, carrier_pay, etc.)
    """
    try:
        # Handle both new schema and legacy format
        if "carrier_name" in data:
            data["pickup_date"] = normalize_date_to_iso(data.get("pickup_date"))
            data["delivery_date"] = normalize_date_to_iso(data.get("delivery_date"))
            return data
        
        pickup = data.get("pickup")
        delivery = data.get("delivery")
        pickup_date = None
        delivery_date = None
        pickup_city = None
        pickup_state = None
        delivery_city = None
        delivery_state = None

        if isinstance(pickup, dict):
            pickup_date = pickup.get("date")
            pickup_city = pickup.get("city")
            pickup_state = pickup.get("state")
        else:
            pickup_date = pickup

        if isinstance(delivery, dict):
            delivery_date = delivery.get("date")
            delivery_city = delivery.get("city")
            delivery_state = delivery.get("state")
        else:
            delivery_date = delivery

        legacy = {
            "carrier_name": data.get("carrier"),
            "driver_name": None,  # Not in new schema, will be extracted separately if needed
            "load_number": data.get("load_number"),
            "carrier_pay": data.get("rate_total"),
            "pickup_date": normalize_date_to_iso(pickup_date or data.get("pickup_date")),
            "delivery_date": normalize_date_to_iso(delivery_date or data.get("delivery_date")),
            "pickup_city": pickup_city,
            "pickup_state": pickup_state,
            "delivery_city": delivery_city,
            "delivery_state": delivery_state,
            "needs_review": data.get("needs_review", False),
            "warnings": data.get("warnings", [])
        }
        return legacy
    except Exception as e:
        print(f"Error converting to legacy format: {str(e)}")
        return data  # Return original if conversion fails


def extract_load_data_from_text(text: str) -> Dict:
    try:
        prompt = """Extract the following information from this rate confirmation/load document text:
        - carrier: The name of the carrier
        - load_number: The load number or reference
        - pickup: First pickup location (city, state) and date (YYYY-MM-DD)
        - delivery: Final delivery location (city, state) and date (YYYY-MM-DD)
        - rate_total: The total rate or carrier pay amount (as a number)
        - needs_review: Set to true if the document is unclear or data seems incorrect
        - warnings: Array of any warnings or issues found (e.g., "Multiple pickups found, using first", "Date format unclear")

        Dates are required. Look for Pickup Date, PU Date, Ship Date, Delivery Date, DEL Date,
        appointment windows, early/late times, and stop schedules. Convert any date format to YYYY-MM-DD.
        If there are multiple pickups, use only the FIRST pickup date and location.
        If there are multiple deliveries, use only the FINAL delivery date and location.

        Document text:
        """ + text[:8000]

        model = os.getenv("OPENAI_MODEL", "gpt-5-mini")
        if not os.getenv("OPENAI_API_KEY"):
            print("Warning: OPENAI_API_KEY environment variable is not set")
            return get_safe_default()

        print(f"Calling OpenAI Responses API with model: {model} (structured outputs)")

        response = openai_responses_create_with_retry(
            client,
            model=model,
            input=[{
                "role": "user",
                "content": [
                    {"type": "input_text", "text": prompt},
                ],
            }],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "ratecon_extract",
                    "schema": RATE_CON_SCHEMA,
                    "strict": False,  # IMPORTANT: don’t brick on minor schema drift
                }
            },
            max_output_tokens=2000,
        )

        data = extract_json_from_response(response)
        if data:
            return convert_to_legacy_format(data)

        print("No usable OCR output; returning AI failure default")
        return get_safe_default_ai_failure(
            "empty_or_unparseable_response",
            "Model returned no usable JSON (timeout, refusal, or malformed output after retries).",
        )

    except Exception as e:
        print(f"Error extracting data from text: {str(e)}")
        import traceback
        traceback.print_exc()
        return get_safe_default_ai_failure("openai_api_error", str(e))


def extract_load_data_from_image(image) -> Dict:
    try:
        base64_image = image_to_base64(image)

        prompt = """Extract the following information from this rate confirmation/load document:
- carrier
- load_number
- pickup: {city, state, date}
- delivery: {city, state, date}
- rate_total
- needs_review
- warnings

Dates are required. Look for Pickup/PU/Ship date and Delivery/DEL/Drop date, including appointment windows.
Convert dates to YYYY-MM-DD. Use FIRST pickup and FINAL delivery if multiple stops exist.
Return JSON only.
"""

        model = os.getenv("OPENAI_MODEL", "gpt-5-mini")
        if not os.getenv("OPENAI_API_KEY"):
            print("OPENAI_API_KEY not set")
            return get_safe_default()

        image_url = f"data:image/png;base64,{base64_image}"

        # Some OpenAI SDK versions don't support the `modalities` argument.
        # We'll avoid it for compatibility.
        response = openai_responses_create_with_retry(
            client,
            model=model,
            input=[{
                "role": "user",
                "content": [
                    {"type": "input_text", "text": prompt},
                    {
                        "type": "input_image",
                        "image_url": {"url": image_url},
                    },
                ],
            }],
            text={
                "format": {
                    "type": "json_schema",
                    "name": "ratecon_extract",
                    "schema": RATE_CON_SCHEMA,
                    "strict": False,
                }
            },
            max_output_tokens=2000,
        )

        data = extract_json_from_response(response)
        if data:
            return convert_to_legacy_format(data)

        print("OpenAI image OCR returned no usable JSON")
        print("DEBUG output_text:", getattr(response, "output_text", None))
        print("DEBUG output item types:", [getattr(x, "type", None) for x in getattr(response, "output", []) or []])
        return get_safe_default_ai_failure(
            "empty_or_unparseable_response",
            "Vision model returned no usable JSON (timeout, refusal, or malformed output after retries).",
        )

    except Exception as e:
        print(f"Error extracting data from image: {str(e)}")
        import traceback
        traceback.print_exc()
        return get_safe_default_ai_failure("openai_vision_error", str(e))



def process_pdf(pdf_path: str) -> Dict:
    """
    Process a PDF file and extract load data.
    Tries text extraction first, then OCRs multiple pages.
    Falls back to Google Vision + Gemini if OpenAI fails.
    Returns LEGACY format (carrier_name, pickup_date, delivery_date, etc).
    """
    try:
        if not os.path.exists(pdf_path):
            raise Exception(f"PDF file not found: {pdf_path}")

        print("Attempting text extraction...")
        extracted_text = extract_text_from_pdf(pdf_path)
        gemini_tried = False

        if extracted_text and is_text_based_pdf(extracted_text):
            print("PDF appears text-based. Extracting from text...")
            # Judge the model result before the text salvage. Salvage fills dates
            # and cities, which used to hide an OpenAI failure and skip Gemini.
            openai_result = extract_load_data_from_text(extracted_text)

            if not is_extraction_failed(openai_result):
                return infer_missing_stop_date(fill_missing_dates(openai_result, extracted_text))

            print("OpenAI extraction failed. Trying Gemini on extracted text...")
            gemini_tried = True
            try:
                gemini_result = extract_with_gemini(extracted_text)
                if gemini_result and not is_extraction_failed(gemini_result):
                    print("Gemini fallback succeeded!")
                    return infer_missing_stop_date(fill_missing_dates(gemini_result, extracted_text))
                print(f"Gemini fallback incomplete. Result: {gemini_result}")
            except Exception as e:
                print(f"Gemini fallback error: {e}")
                import traceback
                traceback.print_exc()
        else:
            print("Converting PDF to images for OCR...")
            images = pdf_to_images(pdf_path)

            if not images:
                print("No pages found in PDF")
                # Try fallbacks even if no images
                openai_result = get_safe_default()
            else:
                def score_legacy(d: Dict) -> int:
                    s = 0
                    if d.get("carrier_name"): s += 1
                    if d.get("load_number"): s += 1
                    if d.get("carrier_pay") not in (None, "", 0): s += 1
                    if d.get("pickup_date"): s += 3
                    if d.get("delivery_date"): s += 3
                    if d.get("pickup_city"): s += 1
                    if d.get("delivery_city"): s += 1
                    return s

                best = None
                best_score = -1

                print(f"OCR processing {len(images)} page(s)...")

                for i, img in enumerate(images):
                    print(f"OCR page {i + 1}/{len(images)}")
                    data = fill_missing_dates(
                        extract_load_data_from_image(img),
                        extracted_text,
                    )

                    # tag which page produced it
                    if data.get("warnings") is None:
                        data["warnings"] = []
                    data["warnings"].append(f"OCR_used_page={i + 1}")

                    s = score_legacy(data)
                    if s > best_score:
                        best = data
                        best_score = s

                    if not is_extraction_failed(data):
                        print(f"Found a complete load on page {i + 1}; stopping early.")
                        best = data
                        break

                openai_result = best if best else get_safe_default()
        
        # Check if OpenAI extraction failed, then try fallbacks
        print(f"Checking if extraction failed... OpenAI result: needs_review={openai_result.get('needs_review')}, has_pickup={bool(openai_result.get('pickup_date'))}, has_delivery={bool(openai_result.get('delivery_date'))}, has_carrier={bool(openai_result.get('carrier_name'))}")
        
        if is_extraction_failed(openai_result):
            print("OpenAI extraction failed or insufficient data. Trying fallback 1: Google Vision + Gemini...")
            
            # Fallback 1: Google Vision + Gemini
            try:
                google_vision_result = fill_missing_dates(
                    extract_with_google_vision(pdf_path),
                    extracted_text,
                )
                if google_vision_result and not is_extraction_failed(google_vision_result):
                    print("Google Vision + Gemini fallback succeeded!")
                    return google_vision_result
                else:
                    print(f"Google Vision + Gemini fallback failed. Result: {google_vision_result}")
            except Exception as e:
                print(f"Google Vision + Gemini fallback error: {e}")
                import traceback
                traceback.print_exc()
            
            # Gemini on text already ran for text-based PDFs. Scanned PDFs still need it.
            if gemini_tried:
                print("Gemini already attempted.")
            elif extracted_text:
                print("Trying Gemini on extracted text...")
                try:
                    gemini_result = fill_missing_dates(
                        extract_with_gemini(extracted_text),
                        extracted_text,
                    )
                    if gemini_result and not is_extraction_failed(gemini_result):
                        print("Gemini fallback succeeded!")
                        return gemini_result
                    else:
                        print(f"Gemini fallback failed. Result: {gemini_result}")
                except Exception as e:
                    print(f"Gemini fallback error: {e}")
                    import traceback
                    traceback.print_exc()
            else:
                print("No extracted text available for Gemini fallback. Trying to extract text from PDF for Gemini...")
                try:
                    fallback_text = extract_text_from_pdf(pdf_path)
                    if fallback_text:
                        gemini_result = fill_missing_dates(
                            extract_with_gemini(fallback_text),
                            fallback_text,
                        )
                        if gemini_result and not is_extraction_failed(gemini_result):
                            print("Gemini fallback (with re-extracted text) succeeded!")
                            return gemini_result
                except Exception as e:
                    print(f"Gemini fallback (with re-extracted text) error: {e}")
            
            print("All fallbacks failed. Returning OpenAI result (may need review).")
            return infer_missing_stop_date(fill_missing_dates(openai_result, extracted_text))
        else:
            return infer_missing_stop_date(fill_missing_dates(openai_result, extracted_text))

    except Exception as e:
        print(f"Error processing PDF: {e}")
        import traceback
        traceback.print_exc()
        return get_safe_default()



if __name__ == "__main__":
    # Test the OCR service
    import sys
    if len(sys.argv) > 1:
        pdf_path = sys.argv[1]
        result = process_pdf(pdf_path)
        print(json.dumps(result, indent=2))
    else:
        print("Usage: python pdf_ocr.py <pdf_path>")

