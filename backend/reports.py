import csv
import io
from datetime import datetime, timezone
from typing import Any, Dict, List


def generate_csv_report(summary: Dict[str, Any]) -> str:
    """Build a structured CSV safety report from live SQLite analytics data."""
    output = io.StringIO()
    writer = csv.writer(output)
    totals = summary["totals"]

    writer.writerow(["VISTA AI Helmet Detection Safety Report"])
    writer.writerow(["Report Period", summary["period"].upper()])
    writer.writerow(["Generated At (UTC)", datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")])
    writer.writerow([])
    writer.writerow(["Summary Metric", "Value"])
    writer.writerow(["Total Persons Detected", totals["total_persons_detected"]])
    writer.writerow(["Helmet Detected", totals["helmet_detected"]])
    writer.writerow(["No Helmet Detected", totals["no_helmet_detected"]])
    writer.writerow(["Total Violations", totals["total_violations"]])
    writer.writerow(["Safety Compliance (%)", f"{totals['safety_compliance_percentage']}%"])
    writer.writerow([])

    writer.writerow(["Violation ID", "Detected At", "Camera Name", "Zone", "Track ID", "Confidence (%)", "Review Status"])
    for v in summary["violations"]:
        writer.writerow([
            v["id"],
            v["detected_at"],
            v["camera_name"],
            v["zone"],
            v["track_id"],
            f"{round(float(v['confidence']) * 100.0, 1)}%",
            v["status"],
        ])

    return output.getvalue()


def _pdf_escape(text: str) -> str:
    safe = text.encode("latin-1", "replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def generate_pdf_report(summary: Dict[str, Any], generated_by: str) -> bytes:
    """Generate a valid multi-page vector PDF report with zero external PDF dependencies."""
    totals = summary["totals"]
    gen_time = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    lines: List[str] = [
        "VISTA - AI HELMET DETECTION SAFETY REPORT",
        f"Period: {summary['period'].upper()}   |   Generated: {gen_time}",
        f"Prepared By: {generated_by}",
        "-" * 78,
        "DETECTION & COMPLIANCE SUMMARY",
        f"  Total Persons Detected : {totals['total_persons_detected']}",
        f"  Helmet Detected        : {totals['helmet_detected']}",
        f"  No Helmet Detected     : {totals['no_helmet_detected']}",
        f"  Total Violations       : {totals['total_violations']}",
        f"  Safety Compliance Rate : {totals['safety_compliance_percentage']}%",
        "-" * 78,
        "VIOLATION RECORDS",
        "ID               DATE/TIME (UTC)       CAMERA               CONF    STATUS",
    ]

    if not summary["violations"]:
        lines.append("No helmet violations recorded during this period.")
    else:
        for v in summary["violations"]:
            dt_short = v["detected_at"][:19].replace("T", " ")
            cam_short = v["camera_name"][:18].ljust(18)
            conf_str = f"{round(float(v['confidence']) * 100.0, 1)}%".rjust(6)
            lines.append(
                f"{v['id'][:15].ljust(15)}  {dt_short.ljust(19)}  {cam_short}  {conf_str}  {v['status']}"
            )

    # Paginate 48 lines per US-Letter page
    lines_per_page = 48
    pages_lines = [lines[i : i + lines_per_page] for i in range(0, len(lines), lines_per_page)]

    objects: List[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog_id = add_obj(b"")  # placeholder 1
    pages_id = add_obj(b"")    # placeholder 2
    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")

    page_ids: List[int] = []
    for p_lines in pages_lines:
        stream_cmds = ["BT", "/F1 9.5 Tf", "45 750 Td", "14 TL"]
        for idx, line in enumerate(p_lines):
            escaped = _pdf_escape(line)
            if idx == 0:
                stream_cmds.append(f"({escaped}) Tj")
            else:
                stream_cmds.append(f"T* ({escaped}) Tj")
        stream_cmds.append("ET")
        stream_bytes = "\n".join(stream_cmds).encode("latin-1")
        content_id = add_obj(
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream"
        )
        page_id = add_obj(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>".encode("ascii")
        )
        page_ids.append(page_id)

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids_str}] /Count {len(page_ids)} >>".encode("ascii")

    pdf_buf = io.BytesIO()
    pdf_buf.write(b"%PDF-1.4\n")
    offsets: List[int] = []
    for idx, obj_body in enumerate(objects, start=1):
        offsets.append(pdf_buf.tell())
        pdf_buf.write(f"{idx} 0 obj\n".encode("ascii"))
        pdf_buf.write(obj_body)
        pdf_buf.write(b"\nendobj\n")

    xref_pos = pdf_buf.tell()
    pdf_buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    pdf_buf.write(b"0000000000 65535 f \n")
    for off in offsets:
        pdf_buf.write(f"{off:010d} 00000 n \n".encode("ascii"))

    pdf_buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return pdf_buf.getvalue()
