# desk

The service desk of the depot: parcels that wait for their recipients, what they owe, and the cash
drawer. Everything is in memory; the journal is the record of what was done.

    import { createDesk, execute, viewParcel } from './index.mjs';

    const desk = createDesk({ operators: [{ id: 'kim', role: 'clerk' }, { id: 'lee', role: 'senior' }] });
    const taken = execute(desk, 'receive', {
      operator: 'kim', recipient: 'Kim Minji', sizeClass: 'M', weightKg: '1.250', shelf: 'A-01',
    });
    const ref = taken.parcels[0].ref;                       // 'DSK-000001'
    execute(desk, 'charge', { operator: 'kim', ref, amount: '12.50', fee: 'handling' });
    execute(desk, 'pay', { operator: 'kim', ref, amount: '12.50', method: 'card' });
    execute(desk, 'handover', { operator: 'kim', refs: [ref], receivedBy: 'Kim Minji' });
    viewParcel(desk, ref).status;                           // 'collected'

Callers are the counter terminals, the hand scanners and the night jobs. They all go through
`execute(desk, name, args)`; nothing outside this directory imports anything but `index.mjs`.

## Layout

    index.mjs        what callers use: createDesk, execute, listCommands, viewParcel, shelfContents,
                     readJournal, drawerBalance, dailyReport, shiftSheet, noticesSince
    commands/        one file per command; the head of each file says what the command takes and
                     when it declines
    commands/index.mjs   the commands by name
    desk.mjs         the desk, its operators and settings, parcel records
    args.mjs         reading the arguments of a command
    refs.mjs         parcel references
    units.mjs        amounts of money and weights as text
    days.mjs         the desk's clock and calendar days
    text.mjs         notes and names
    tags.mjs         tags on parcels
    shelves.mjs      shelves and their capacity
    tariff.mjs       fees by size class
    guards.mjs       what stands in the way of changing a parcel
    limits.mjs       who may give which command and how much money one command may move
    drawer.mjs       the cash drawer
    journal.mjs      the journal and voucher numbers
    requests.mjs     requests that arrive twice
    outcome.mjs      what a command gives back
    report.mjs       the day report
    closing.mjs      the shift sheet
    notices.mjs      what recipients are told

## Commands

    receive    take a parcel in and put it on a shelf
    relocate   move parcels to another shelf
    reweigh    correct the weight of a parcel
    relabel    correct the recipient or the size class of a parcel
    annotate   put tags on a parcel or take them off
    hold       put a parcel on hold until a given day
    release    lift the hold on a parcel
    extend     let parcels stay longer, against the daily storage fee
    charge     put a fee on a parcel
    waive      let a customer off part or all of what a parcel owes
    pay        take a payment towards what a parcel owes
    handover   give parcels to the person who came for them
    forward    send parcels on to another depot
    dispose    get rid of parcels nobody came for
    float      put change money into the drawer
    bank       take cash out of the drawer for the bank run
    undo       take back a command

## Parcels

A parcel is `stored` or `held` while it is at the desk and `collected`, `forwarded` or `disposed` once
it has left. `viewParcel` shows it with money and weight as text:

    { ref, status, shelf, sizeClass, weightKg, recipient, receivedOn, storedUntil, hold, tags,
      charged, waived, paid, balance, version, updatedAt, updatedBy }

`balance` is what the parcel still owes: charged, less waived, less paid.

## Tests

    node --test test/desk-*.test.mjs
