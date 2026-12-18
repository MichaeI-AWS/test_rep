"""
Clean the 2014 West Africa Ebola outbreak time series (WHO situation reports).

Source : https://github.com/cmrivers/ebola  (country_timeseries.csv)
Grain  : one row per (report date, country) after cleaning.

The maintainer warns the data are hand-digitised and inconsistent. This script
finds six specific defects, fixes what can be fixed deterministically, and
*flags* the rest rather than silently overwriting real numbers.

    python clean_ebola.py

Outputs to output/:
    ebola_tidy.csv      cleaned, tidy, one row per (date, country)
    issues.csv          every flagged record, with the reason
    cleaning_report.md  human-readable audit trail
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #

RAW_PATH = Path("data/country_timeseries_raw.csv")
OUT_DIR = Path("output")

RAW_DATE_FORMAT = "%m/%d/%Y"
OUTBREAK_START = pd.Timestamp("2014-03-22")  # day 0 in the source data

# Wide columns are named "<Metric>_<Country>", e.g. "Cases_SierraLeone".
WIDE_SEPARATOR = "_"

# Key columns that must never be treated as wide value columns, even though
# `day_index` happens to contain the separator character.
KEY_COLUMNS = ["date", "day_index"]

# Countries whose names need a space reinserted after the wide split.
COUNTRY_RENAMES = {
    "SierraLeone": "Sierra Leone",
    "UnitedStates": "United States",
}


# --------------------------------------------------------------------------- #
# Issue log
# --------------------------------------------------------------------------- #


@dataclass
class Audit:
    """Collects what each step found and changed, for the final report."""

    steps: list[tuple[str, str]] = field(default_factory=list)
    flagged: list[pd.DataFrame] = field(default_factory=list)

    def record(self, step: str, detail: str) -> None:
        self.steps.append((step, detail))
        print(f"  [{step}] {detail}")

    def flag(self, rows: pd.DataFrame, reason: str) -> None:
        if rows.empty:
            return
        self.flagged.append(rows.assign(issue=reason))

    def issues_frame(self) -> pd.DataFrame:
        if not self.flagged:
            return pd.DataFrame(columns=["date", "country", "issue"])
        return (
            pd.concat(self.flagged, ignore_index=True)
            .sort_values(["date", "country"])
            .reset_index(drop=True)
        )


# --------------------------------------------------------------------------- #
# Step 1 — load
# --------------------------------------------------------------------------- #


def load_raw(path: Path, audit: Audit) -> pd.DataFrame:
    df = pd.read_csv(path)
    audit.record("load", f"{len(df)} rows x {df.shape[1]} columns from {path}")
    return df


# --------------------------------------------------------------------------- #
# Step 2 — parse dates, restore chronological order
# --------------------------------------------------------------------------- #


def parse_dates(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """Dates arrive as M/D/YYYY strings, newest first. Make them real dates,
    oldest first. An explicit format is used so a malformed value raises
    instead of being silently reinterpreted."""
    df = df.copy()
    df["date"] = pd.to_datetime(df["Date"], format=RAW_DATE_FORMAT)

    unparsed = int(df["date"].isna().sum())
    duplicates = int(df["date"].duplicated().sum())
    was_sorted = bool(df["date"].is_monotonic_increasing)

    df = df.sort_values("date").reset_index(drop=True)
    audit.record(
        "dates",
        f"parsed to datetime ({unparsed} unparseable, {duplicates} duplicate dates); "
        f"reordered oldest-first (was chronological: {was_sorted})",
    )
    return df


# --------------------------------------------------------------------------- #
# Step 3 — recompute the derived Day column
# --------------------------------------------------------------------------- #


def recompute_day_index(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """`Day` is meant to be days elapsed since the first report. It is derived
    from `Date`, so it is redundant — and where the two disagree, the date is
    the source of truth. Recompute rather than trust it."""
    df = df.copy()
    df["day_index"] = (df["date"] - OUTBREAK_START).dt.days

    mismatched = df.loc[df["Day"] != df["day_index"], ["date", "Day", "day_index"]]
    audit.record(
        "day_index",
        f"recomputed from date; {len(mismatched)} of {len(df)} original values "
        f"were wrong",
    )
    return df.drop(columns=["Day", "Date"])


# --------------------------------------------------------------------------- #
# Step 4 — reshape wide to tidy
# --------------------------------------------------------------------------- #


def reshape_to_tidy(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """Sixteen columns encode two variables (metric x country) in their names.
    Split that into rows so country and metric become data, not headers."""
    value_columns = [
        c for c in df.columns if WIDE_SEPARATOR in c and c not in KEY_COLUMNS
    ]

    long = df.melt(
        id_vars=KEY_COLUMNS,
        value_vars=value_columns,
        var_name="wide_column",
        value_name="value",
    )
    long[["metric", "country"]] = long["wide_column"].str.split(
        WIDE_SEPARATOR, n=1, expand=True
    )
    long["country"] = long["country"].replace(COUNTRY_RENAMES)

    tidy = (
        long.pivot_table(
            index=["date", "day_index", "country"],
            columns="metric",
            values="value",
        )
        .rename(columns={"Cases": "cases", "Deaths": "deaths"})
        .reset_index()
        .rename_axis(columns=None)
    )

    audit.record(
        "reshape",
        f"{len(value_columns)} wide columns -> tidy rows keyed on (date, country); "
        f"{len(tidy)} rows across {tidy['country'].nunique()} countries",
    )
    return tidy


# --------------------------------------------------------------------------- #
# Step 5 — drop structurally empty rows
# --------------------------------------------------------------------------- #


def drop_empty_observations(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """Reshaping creates a row for every date x country pair, but WHO only
    reported a handful of countries on any given date. Rows with neither a case
    nor a death count carry no information and are dropped -- this is padding
    the reshape introduced, not data loss."""
    keep = df[["cases", "deaths"]].notna().any(axis=1)
    audit.record(
        "empty rows",
        f"dropped {int((~keep).sum())} date/country pairs with no reported figures",
    )
    return df.loc[keep].reset_index(drop=True)


# --------------------------------------------------------------------------- #
# Step 6 — flag impossible cumulative decreases
# --------------------------------------------------------------------------- #


def flag_cumulative_decreases(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """These are cumulative totals, so they can never fall. Where they do, the
    source has a transcription error or a downward WHO revision -- we cannot
    tell which, so the raw value is preserved and a running maximum is added
    alongside it. Analysts choose which to use; nothing is destroyed."""
    df = df.sort_values(["country", "date"]).copy()

    for metric in ("cases", "deaths"):
        by_country = df.groupby("country", sort=False)[metric]
        # Compare against the most recent *reported* figure, not the previous
        # row: a plain .diff() across a reporting gap yields NaN and hides the
        # decrease entirely.
        previous = by_country.transform(lambda s: s.ffill().shift())
        df[f"{metric}_decreased"] = (df[metric] < previous).fillna(False)
        df[f"{metric}_running_max"] = by_country.cummax()

    for metric in ("cases", "deaths"):
        hits = df.loc[df[f"{metric}_decreased"], ["date", "country", metric]]
        audit.flag(hits, f"cumulative {metric} decreased from previous report")

    total = int(df[["cases_decreased", "deaths_decreased"]].to_numpy().sum())
    audit.record(
        "monotonicity",
        f"{total} impossible decreases flagged; raw values kept, "
        f"*_running_max columns added",
    )
    return df.sort_values(["date", "country"]).reset_index(drop=True)


# --------------------------------------------------------------------------- #
# Step 7 — flag logical impossibilities
# --------------------------------------------------------------------------- #


def flag_deaths_exceeding_cases(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """Deaths are a subset of cases, so deaths > cases is always an error."""
    df = df.copy()
    df["deaths_exceed_cases"] = (df["deaths"] > df["cases"]).fillna(False)

    hits = df.loc[df["deaths_exceed_cases"], ["date", "country", "cases", "deaths"]]
    audit.flag(hits, "deaths exceed cases")
    audit.record("logic check", f"{len(hits)} rows where deaths > cases")
    return df


# --------------------------------------------------------------------------- #
# Step 8 — describe missingness (deliberately do not impute)
# --------------------------------------------------------------------------- #


def audit_missingness(df: pd.DataFrame, audit: Audit) -> pd.DataFrame:
    """Missingness here means "WHO did not publish a figure that day", not
    "the value is unknown-but-average". Filling it with a mean would invent
    outbreak history, so gaps are left as NA and measured instead."""
    gaps = df[["cases", "deaths"]].isna().sum()
    audit.record(
        "missingness",
        f"{int(gaps['cases'])} missing case counts, {int(gaps['deaths'])} missing "
        f"death counts left as NA (reporting gaps, not unknown values)",
    )
    return df


# --------------------------------------------------------------------------- #
# Step 9 — validate
# --------------------------------------------------------------------------- #


def run_checks(df: pd.DataFrame) -> dict[str, bool]:
    """Assertions that must hold on the cleaned output. If the pipeline
    silently breaks later, these fail loudly."""
    return {
        "unique (date, country) key": not df.duplicated(["date", "country"]).any(),
        "dates parsed": pd.api.types.is_datetime64_any_dtype(df["date"]),
        "chronologically sorted": df["date"].is_monotonic_increasing,
        "day_index matches date": (
            (df["date"] - OUTBREAK_START).dt.days == df["day_index"]
        ).all(),
        "no negative counts": not (df[["cases", "deaths"]] < 0).any().any(),
        "every row has a figure": df[["cases", "deaths"]].notna().any(axis=1).all(),
        # NA marks a reporting gap and is left in place, so monotonicity is
        # asserted over the reported values only.
        "running max is non-decreasing": all(
            g["cases_running_max"].dropna().is_monotonic_increasing
            for _, g in df.sort_values("date").groupby("country")
        ),
    }


def validate(df: pd.DataFrame) -> list[str]:
    """Run the checks, print a PASS/FAIL line for each, return the failures."""
    checks = run_checks(df)
    print("\nValidation")
    for name, passed in checks.items():
        print(f"  {'PASS' if passed else 'FAIL'}  {name}")
    return [name for name, passed in checks.items() if not passed]


# --------------------------------------------------------------------------- #
# Reporting
# --------------------------------------------------------------------------- #


def write_report(df: pd.DataFrame, audit: Audit, failures: list[str]) -> None:
    issues = audit.issues_frame()
    lines = [
        "# Ebola time series — cleaning report",
        "",
        "Source: WHO situation reports via github.com/cmrivers/ebola",
        f"Cleaned rows: {len(df)} | Countries: {df['country'].nunique()} | "
        f"Dates: {df['date'].min():%Y-%m-%d} to {df['date'].max():%Y-%m-%d}",
        "",
        "## What the pipeline did",
        "",
    ]
    lines += [f"- **{step}** — {detail}" for step, detail in audit.steps]
    lines += ["", "## Flagged records (kept, not corrected)", ""]

    if issues.empty:
        lines.append("None.")
    else:
        counts = issues["issue"].value_counts()
        lines += [f"- {reason}: {n}" for reason, n in counts.items()]
        lines += ["", "First 40 flagged records:", "", "```"]
        lines.append(issues.head(40).to_string(index=False))
        lines.append("```")

    lines += ["", "## Validation", ""]
    lines.append("All checks passed." if not failures else f"FAILED: {failures}")

    (OUT_DIR / "cleaning_report.md").write_text("\n".join(lines))


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #


def main() -> None:
    OUT_DIR.mkdir(exist_ok=True)
    audit = Audit()

    print("Cleaning\n")
    tidy = (
        load_raw(RAW_PATH, audit)
        .pipe(parse_dates, audit)
        .pipe(recompute_day_index, audit)
        .pipe(reshape_to_tidy, audit)
        .pipe(drop_empty_observations, audit)
        .pipe(flag_cumulative_decreases, audit)
        .pipe(flag_deaths_exceeding_cases, audit)
        .pipe(audit_missingness, audit)
    )

    failures = validate(tidy)

    tidy.to_csv(OUT_DIR / "ebola_tidy.csv", index=False)
    audit.issues_frame().to_csv(OUT_DIR / "issues.csv", index=False)
    write_report(tidy, audit, failures)

    print(f"\nWrote {len(tidy)} rows to {OUT_DIR / 'ebola_tidy.csv'}")
    if failures:
        raise SystemExit(f"Validation failed: {failures}")


if __name__ == "__main__":
    main()
