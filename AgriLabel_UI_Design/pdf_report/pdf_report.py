"""AgriLabel safety report: a single A4 PDF, built offline with PyMuPDF.

build_pdf(report: dict) -> bytes          (see SAMPLE at the bottom for the shape)
All label-derived text is HTML-escaped. Crops are optional PNG bytes; with no crop
(synthetic demo, or a report reopened from history) the quotation is printed instead.
"""
from html import escape
import io
import pymupdf

W, H, M = 595, 842, 40
BANNER = "Follow the label and consult an agri officer."
INK, LEAF, HAZ, RED, AMBER, SLATE = "#10221A", "#14532D", "#F2C200", "#B3261E", "#8A4B00", "#44546A"
STATUS = {"READ_OK": ("Read from label", SLATE), "CONFLICT": ("Front and back differ", RED),
          "AMBIGUOUS": ("Unclear, check bottle", AMBER), "UNREADABLE": ("Could not read", RED),
          "NOT_DETECTED": ("Not detected by scan", SLATE), "NOT_APPLICABLE": ("Does not apply", SLATE)}
CSS = f"""*{{font-family:sans-serif;margin:0;padding:0}} p,h1,h2{{margin:0}} body{{color:{INK};font-size:10.5px;line-height:1.3}}
h1{{font-size:22px}} h2{{font-size:13px;color:{LEAF}}} .s{{font-size:8.5px;color:{SLATE}}} b{{font-weight:bold}}"""


def _rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def _height(html, width):
    doc = pymupdf.open()
    page = doc.new_page(width=W, height=2000)
    spare, _ = page.insert_htmlbox(pymupdf.Rect(0, 0, width, 2000), html, css=CSS, scale_low=1)
    doc.close()
    if spare < 0:
        raise ValueError("text block too tall for the report")
    return 2000 - spare + 2


class _Doc:
    def __init__(self, report):
        self.r, self.doc = report, pymupdf.open()
        self.new_page()

    def new_page(self):
        self.page = self.doc.new_page(width=W, height=H)
        self.page.draw_rect(pymupdf.Rect(0, 0, W, 34), color=None, fill=_rgb(LEAF))
        self.text(M, 9, W - 2 * M, '<b style="color:#fff;font-size:12px">AgriLabel AI: label safety report</b>')
        self.page.draw_rect(pymupdf.Rect(0, 34, W, 54), color=None, fill=_rgb(HAZ))
        self.text(M, 37, W - 2 * M, f'<b style="font-size:11px">{BANNER}</b>')
        self.y = 66

    def text(self, x, y, width, html):
        h = _height(html, width)
        self.page.insert_htmlbox(pymupdf.Rect(x, y, x + width, y + h), html, css=CSS, scale_low=1)
        return h

    def room(self, h):
        if self.y + h > H - 58:
            self.new_page()
            return True
        return False

    def block(self, html, fill=None, border=None, pad=8, gap=8):
        width = W - 2 * M - 2 * pad
        h = _height(html, width) + 2 * pad
        self.room(h)
        if fill or border:
            self.page.draw_rect(pymupdf.Rect(M, self.y, W - M, self.y + h), width=1.5,
                                color=_rgb(border) if border else None,
                                fill=_rgb(fill) if fill else None)
        self.text(M + pad, self.y + pad, width, html)
        self.y += h + gap

    @staticmethod
    def _crop_size(png, max_w, max_h=13):
        pm = pymupdf.Pixmap(png)
        k = min(max_w / pm.width, max_h / pm.height)
        return pm.width * k, pm.height * k

    def row(self, f, section=None):
        """label column | value + proof | status. Never splits across pages."""
        label, colour = STATUS[f["status"]]
        x2, x3, vw = M + 108, W - M - 104, W - 2 * M - 108 - 112
        if f["status"] == "CONFLICT" or f.get("candidates"):
            html = "".join(f'<p><b>{escape(c["source"])}: {escape(c["value"])}</b></p>'
                           f'<p class="s">&ldquo;{escape(c["quote"])}&rdquo;</p>' for c in f["candidates"])
            html += f'<p style="color:{AMBER}"><b>The app does not choose. Check the bottle.</b></p>'
            crop = None
        elif f.get("value"):
            crop = f.get("crop")
            html = f'<p style="font-size:11.5px"><b>{escape(f["value"])}</b></p>'
            if not crop:
                html += f'<p class="s">&ldquo;{escape(f["quote"])}&rdquo; {escape(f.get("source", ""))}</p>'
        else:
            crop = None
            html = ("<p>Not detected by scan. Check the printed label.</p>" if f["status"] == "NOT_DETECTED"
                    else "<p>No value shown. Check the printed label.</p>")
        if f.get("note"):
            html += f'<p style="color:{AMBER}"><b>{escape(f["note"])}</b></p>'
        th = _height(html, vw)
        cw, ch = self._crop_size(crop, vw) if crop else (0, 0)
        h = max(th + (ch + 3 if crop else 0), 26) + 10
        if self.room(h + (26 if section else 0)):
            section = section or f.get("_section")
        if section:
            h2h = self.text(M, self.y, 300, f"<h2>{section}</h2>")
            self.page.draw_line((M, self.y + h2h + 2), (W - M, self.y + h2h + 2), color=_rgb(LEAF), width=1.5)
            self.y += h2h + 4
        top = self.y + 5
        self.text(M, top, 100, f'<b style="color:{SLATE}">{escape(f["label"])}</b>')
        self.text(x2, top, vw, html)
        if crop:
            self.page.insert_image(pymupdf.Rect(x2, top + th, x2 + cw, top + th + ch), stream=crop)
        self.text(x3, top, 104, f'<p style="color:{colour};font-size:8.5px;text-align:right"><b>{label}</b></p>'
                  + (f'<p class="s" style="text-align:right">{escape(f.get("source", ""))}</p>' if crop else ""))
        self.y += h
        self.page.draw_line((M, self.y), (W - M, self.y), color=_rgb("#D3DBD5"), width=0.6)

    def footer(self):
        n = self.doc.page_count
        for i, p in enumerate(self.doc, 1):
            self.page = p
            p.draw_line((M, H - 48), (W - M, H - 48), color=_rgb("#D3DBD5"), width=0.6)
            self.text(M, H - 43, W - 2 * M,
                      f'<p class="s">Not an official agricultural safety certificate. {BANNER}</p>'
                      f'<p class="s">Scan ID {escape(self.r["scan_id"])}. Page {i} of {n}.</p>')


def build_pdf(r):
    d = _Doc(r)
    if r.get("demo"):
        d.block(f'<p style="color:{RED}"><b>{escape(r["demo"])}</b></p>', border=RED, pad=6)
    d.block(f'<h1>{escape(r["product_name"] or "Product name not detected")}</h1>'
            f'<p>{escape(r["subtitle"])}</p>', pad=0)
    fields = [f for s in r["sections"] for f in s["fields"]]
    check = [f for f in fields if f["status"] not in ("READ_OK", "NOT_APPLICABLE")]
    if check:
        items = "".join(f'<p>&bull; <b>{escape(f["label"])}:</b> {STATUS[f["status"]][0].lower()}</p>' for f in check)
        d.block(f'<p style="color:{AMBER};font-size:12px"><b>Check these on the bottle ({len(check)})</b></p>{items}',
                fill="#FFF4D6", border="#D49A00")
    for s in r["sections"]:
        first = True
        for f in s["fields"]:
            f = dict(f, _section=s["title"])
            if f.get("dose"):
                if first:
                    d.room(130)
                    d.block(f'<h2>{s["title"]}</h2>', pad=0, gap=2)
                    first = False
                _dose(d, f)
                continue
            d.row(f, s["title"] if first else None)
            first = False
        d.y += 10
    d.block('<p class="s"><b>About this report.</b> "Read from label" means the value matches the scanned text; '
            'it is not independently verified. "Not detected by scan" does not mean it is missing from the label. '
            f'{escape(r["translation_notice"])}</p>', pad=0)
    d.footer()
    d.doc.set_metadata({"title": f'AgriLabel report: {r["product_name"]}', "producer": "AgriLabel AI"})
    d.doc.subset_fonts()
    out = d.doc.tobytes(garbage=4, deflate=True)
    d.doc.close()
    return out


def _dose(d, f):
    status, colour = STATUS[f["status"]]
    value = escape(f["value"]).replace("\n", "<br>") if f.get("value") else "No value shown. Check the printed label."
    html = (f'<p style="color:{SLATE}"><b>Dose, exactly as printed</b> &nbsp; <span style="color:{colour}">{status}</span></p>'
            f'<p style="font-size:14px"><b>{value}</b></p>'
            + (f'<p class="s">&ldquo;{escape(f["quote"])}&rdquo; {escape(f.get("source", ""))}</p>' if f.get("quote") else "")
            + f'<p style="color:{RED}"><b>Never calculate or scale a dose.</b></p>')
    d.block(html, fill="#FFF4D6", border="#D49A00")


# ---------------------------------------------------------------- sample
if __name__ == "__main__":
    import pathlib
    here = pathlib.Path(__file__).parent
    A = here.parent / "prototype" / "assets"

    def F(label, key, value=None, status="READ_OK", side="Front of label", quote=None, **kw):
        c = A / f"crop_{key}.png"
        return dict(label=label, value=value, status=status, source=side, quote=quote or value,
                    crop=c.read_bytes() if value and c.exists() else None, **kw)

    wear = "Wear gloves, face mask, goggles and full-sleeve clothing."
    SAMPLE = {
        "scan_id": "SAMPLE-0001", "product_name": "SampleGuard Demo",
        "subtitle": "Insecticide. Pesticide category. Scanned 23 Dec 2026, front and back.",
        "demo": "SAMPLE REPORT. Fictional product and placeholder dose. Do not use for any real spraying.",
        "translation_notice": "Interface wording in English is pending team review. Printed label text is not translated.",
        "sections": [
            {"title": "Safety first", "fields": [
                F("Protective equipment", "ppe", wear),
                F("Toxicity warning", "tox", "Warning: Harmful if swallowed or inhaled."),
                F("Precautions", "prec", "Do not eat, drink or smoke while spraying."),
                F("First aid", "aid", "If swallowed, do not induce vomiting. See a doctor at once."),
                F("Do not mix with", "mix", "Do not mix with alkaline products.",
                  note="Not being listed does not mean it is safe to mix.")]},
            {"title": "Use on the crop", "fields": [
                F("Dose", "dose", "Dose: XX ml in YY litres of water (placeholder)", dose=True),
                F("Crops printed", "crops", "Cotton, Chilli"),
                F("How to apply", "method", "Foliar spray"),
                F("Waiting period", "wait", status="CONFLICT", candidates=[
                    {"source": "Front", "value": "14 days", "quote": "Waiting period: 14 days before harvest."},
                    {"source": "Back", "value": "21 days", "quote": "Pre-harvest interval: 21 days."}])]},
            {"title": "Storage and disposal", "fields": [
                F("Storage", "store", "Store away from food and out of reach of children.", side="Back of label"),
                F("Disposal", "disp", "Destroy empty container. Do not reuse.", side="Back of label")]},
            {"title": "About the product", "fields": [
                F("Active ingredient", "ai", "Demozin 00% EC"),
                F("Manufacturer", "mfr", "Example Agro Pvt. Ltd. (fictional)"),
                F("Expiry date", "none", status="NOT_DETECTED")]},
        ],
    }
    (here / "sample_report.pdf").write_bytes(build_pdf(SAMPLE))
