<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - operator-facing Pacific Time.
 *
 * Timestamps stay UTC (Unix seconds) in the status register, the maintenance
 * state and the API. Only the labels and the admin form values use Pacific
 * Time. The zone database picks PST or PDT from the date, so the label is
 * correct in both halves of the year without a manual switch.
 */

function atasoft_time_zone(): DateTimeZone
{
    static $zone = null;
    if (!$zone instanceof DateTimeZone) {
        $zone = new DateTimeZone('America/Los_Angeles');
    }
    return $zone;
}

function atasoft_time_label(int $timestamp, string $empty = 'Not recorded'): string
{
    if ($timestamp <= 0) {
        return $empty;
    }
    return (new DateTimeImmutable('@' . $timestamp))
        ->setTimezone(atasoft_time_zone())
        ->format('j M Y, g:i A T');
}

function atasoft_time_date(int $timestamp, string $empty = 'Not recorded'): string
{
    if ($timestamp <= 0) {
        return $empty;
    }
    return (new DateTimeImmutable('@' . $timestamp))
        ->setTimezone(atasoft_time_zone())
        ->format('j M Y');
}

/** A Pacific wall-clock value for the status update fallback, no zone. */
function atasoft_time_input(int $timestamp): string
{
    if ($timestamp <= 0) {
        return '';
    }
    return (new DateTimeImmutable('@' . $timestamp))
        ->setTimezone(atasoft_time_zone())
        ->format('Y-m-d\TH:i');
}

/**
 * Build a Pacific wall-clock value from a date and a 12-hour clock.
 * 12 AM becomes 00:xx and 12 PM stays 12:xx, so the stored value is always
 * the 24-hour form the parser expects.
 */
function atasoft_time_from_parts(string $date, int $hour, int $minute, string $meridiem): string
{
    $date = trim($date);
    if ($date === '') {
        return '';
    }
    if ($hour < 1 || $hour > 12) {
        $hour = 12;
    }
    if ($minute < 0 || $minute > 59) {
        $minute = 0;
    }
    $meridiem = strtoupper(trim($meridiem)) === 'AM' ? 'AM' : 'PM';
    $hour24 = ($hour % 12) + ($meridiem === 'AM' ? 0 : 12);
    return sprintf('%sT%02d:%02d', $date, $hour24, $minute);
}

/**
 * Parse a stored or submitted time into UTC seconds.
 *
 * A value with an explicit offset (Z, +08:00) is respected. A bare
 * "YYYY-MM-DDTHH:MM" from <input type="datetime-local"> is a Pacific wall
 * clock: 8:30 PM in December is 04:30 UTC the next day (PST), while the same
 * clock time in July is 03:30 UTC (PDT).
 */
function atasoft_time_parse(string $value): int
{
    $value = trim($value);
    if ($value === '') {
        return 0;
    }
    if (preg_match('/(?:Z|[+-]\d{2}:?\d{2})$/', $value) === 1) {
        try {
            return (new DateTimeImmutable($value))->getTimestamp();
        } catch (Throwable $error) {
            return 0;
        }
    }
    $formats = ['Y-m-d\TH:i:s', 'Y-m-d\TH:i', 'Y-m-d H:i:s', 'Y-m-d H:i'];
    foreach ($formats as $format) {
        $date = DateTimeImmutable::createFromFormat('!' . $format, $value, atasoft_time_zone());
        $errors = DateTimeImmutable::getLastErrors();
        if ($date instanceof DateTimeImmutable
            && ($errors === false || ($errors['warning_count'] === 0 && $errors['error_count'] === 0))) {
            return $date->getTimestamp();
        }
    }
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) === 1) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value, atasoft_time_zone());
        if ($date instanceof DateTimeImmutable) {
            return $date->getTimestamp();
        }
    }
    return 0;
}
