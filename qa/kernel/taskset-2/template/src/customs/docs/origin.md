# Preference under trade agreements

A line may claim the preferential rate of a trade agreement:

    preference: { agreement: 'RCEP', certificate: { number: 'VN-2026-000381', issuedOn: '2026-02-20' } }

`evaluatePreference(claim, shipment, schedule)` decides the claim. `shipment` is `{ origin, date,
transhipment }`: the country of origin of the line, the date of acceptance at the office and the countries
the consignment passed through (the `transhipment` of the declaration; none when it is left out).

## Agreements

    schedule.agreements = {
      RCEP: { members: ['CN', 'JP', 'AU', 'NZ', 'ASEAN'], certificateValidDays: 365, directShipment: true },
      ...
    }
    schedule.countryGroups = { ASEAN: ['BN', 'ID', ...], ... }

`members` lists countries and names of country groups. A name that is a key of `schedule.countryGroups`
stands for the countries of that group; any other entry is a country. Groups do not contain groups.

`membersOf(schedule, agreement)` returns the countries of an agreement with the groups replaced by their
countries, each country once, in ascending order. It fails with `NotFoundError` `UNKNOWN_AGREEMENT` for a name
that is not a key of `schedule.agreements`. Like every function it answers for the schedule it is given:
two schedules may define an agreement of the same name differently.

## Certificates of origin

A certificate is valid for `certificateValidDays` days, and the day of issue is the first of them. A
certificate issued on 1 January 2026 under an agreement with 365 days can be used up to and including
31 December 2026; issued on 1 March 2026 with 180 days, up to and including 27 August 2026.
`lastValidDay(issuedOn, certificateValidDays)` gives that last day.

A certificate can be used from its day of issue on.

## The decision

The claim is checked in this order, and the first check that fails decides the reason. A claim that fails
several checks is refused for the first of them only.

| # | Check | Reason when it fails |
| --- | --- | --- |
| 1 | the agreement is a key of `schedule.agreements` | `UNKNOWN_AGREEMENT` |
| 2 | the country of origin is a member of the agreement | `NOT_A_MEMBER` |
| 3 | the claim has a certificate | `NO_CERTIFICATE` |
| 4 | the certificate was issued on or before the date of acceptance | `CERTIFICATE_NOT_YET_VALID` |
| 5 | the date of acceptance is not after the last valid day of the certificate | `CERTIFICATE_EXPIRED` |
| 6 | when the agreement has `directShipment: true`: every country of transhipment is a member of the agreement | `NOT_DIRECT` |

The result is `{ status: 'granted' }` or `{ status: 'denied', reason }`. A refused claim is not an error:
the line is assessed at the general rate.

Whether a granted preference changes the duty is a matter of the tariff: see `docs/duty-and-taxes.md`,
"Preference".
