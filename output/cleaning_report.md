# Ebola time series — cleaning report

Source: WHO situation reports via github.com/cmrivers/ebola
Cleaned rows: 375 | Countries: 8 | Dates: 2014-03-22 to 2015-01-05

## What the pipeline did

- **load** — 122 rows x 18 columns from data/country_timeseries_raw.csv
- **dates** — parsed to datetime (0 unparseable, 0 duplicate dates); reordered oldest-first (was chronological: False)
- **day_index** — recomputed from date; 8 of 122 original values were wrong
- **reshape** — 16 wide columns -> tidy rows keyed on (date, country); 375 rows across 8 countries
- **empty rows** — dropped 0 date/country pairs with no reported figures
- **monotonicity** — 32 impossible decreases flagged; raw values kept, *_running_max columns added
- **logic check** — 1 rows where deaths > cases
- **missingness** — 3 missing case counts, 9 missing death counts left as NA (reporting gaps, not unknown values)

## Flagged records (kept, not corrected)

- cumulative cases decreased from previous report: 18
- cumulative deaths decreased from previous report: 14
- deaths exceed cases: 1

First 40 flagged records:

```
      date       country  cases                                            issue  deaths
2014-03-28       Liberia    3.0  cumulative cases decreased from previous report     NaN
2014-03-28       Liberia    NaN cumulative deaths decreased from previous report     3.0
2014-03-28  Sierra Leone    2.0  cumulative cases decreased from previous report     NaN
2014-03-28  Sierra Leone    NaN cumulative deaths decreased from previous report     2.0
2014-03-29       Liberia    NaN cumulative deaths decreased from previous report     2.0
2014-04-20       Liberia    NaN cumulative deaths decreased from previous report     6.0
2014-04-22  Sierra Leone    0.0  cumulative cases decreased from previous report     NaN
2014-04-22  Sierra Leone    NaN cumulative deaths decreased from previous report     0.0
2014-05-01       Liberia   13.0  cumulative cases decreased from previous report     NaN
2014-05-10        Guinea  233.0  cumulative cases decreased from previous report     NaN
2014-05-10        Guinea    NaN cumulative deaths decreased from previous report   157.0
2014-05-10       Liberia   12.0  cumulative cases decreased from previous report     NaN
2014-06-10       Liberia   13.0                              deaths exceed cases    24.0
2014-06-18        Guinea  390.0  cumulative cases decreased from previous report     NaN
2014-06-18  Sierra Leone    NaN cumulative deaths decreased from previous report    28.0
2014-07-02        Guinea  412.0  cumulative cases decreased from previous report     NaN
2014-07-06        Guinea  408.0  cumulative cases decreased from previous report     NaN
2014-07-12        Guinea  406.0  cumulative cases decreased from previous report     NaN
2014-07-12        Guinea    NaN cumulative deaths decreased from previous report   304.0
2014-07-17        Guinea  410.0  cumulative cases decreased from previous report     NaN
2014-08-11       Nigeria   12.0  cumulative cases decreased from previous report     NaN
2014-09-07       Nigeria   21.0  cumulative cases decreased from previous report     NaN
2014-09-10       Senegal    1.0  cumulative cases decreased from previous report     NaN
2014-09-21       Nigeria   20.0  cumulative cases decreased from previous report     NaN
2014-10-14 United States    NaN cumulative deaths decreased from previous report     0.0
2014-10-19         Spain    NaN cumulative deaths decreased from previous report     0.0
2014-10-25       Liberia    NaN cumulative deaths decreased from previous report  2413.0
2014-10-29        Guinea 1667.0  cumulative cases decreased from previous report     NaN
2014-10-31       Liberia 6525.0  cumulative cases decreased from previous report     NaN
2014-11-02  Sierra Leone 4759.0  cumulative cases decreased from previous report     NaN
2014-11-02  Sierra Leone    NaN cumulative deaths decreased from previous report  1070.0
2014-11-10       Liberia    NaN cumulative deaths decreased from previous report  2812.0
2014-11-18       Liberia    NaN cumulative deaths decreased from previous report  2963.0
```

## Validation

All checks passed.