<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - airports and the local-chat regions.
 *
 * The local chat is not "the airport I picked in the dropdown". It is the
 * airspace the signed-in controller actually works, read from the same AWDEV
 * online-controller feed the radar already uses. Two airports that belong to the
 * same published region (Rockford: IRFD, IMLR, IGAR, IBLT) share one local
 * channel, because a Rockford Tower controller and a Rockford Ground controller
 * are working the same place. Perth Tower is a different channel.
 *
 * These groups come from each airport's published ChartsLinkPath in
 * src/data/AirportInfo.js ("Rockford/Mellor", "Cyprus/Larnaca", ...). The data
 * is duplicated here deliberately: PHP must not parse a browser ES module at
 * runtime, and this table is small and reviewed with the airport list.
 */

function atasoft_auth_airport_groups(): array
{
    return [
        // Rockford
        'IRFD' => 'Rockford',
        'IMLR' => 'Rockford',
        'IGAR' => 'Rockford',
        'IBLT' => 'Rockford',
        // Cyprus
        'ILAR' => 'Cyprus',
        'IPAP' => 'Cyprus',
        'IIAB' => 'Cyprus',
        'IHEN' => 'Cyprus',
        'IBAR' => 'Cyprus',
        // Izolirani
        'IZOL' => 'Izolirani',
        'IJAF' => 'Izolirani',
        'ISCM' => 'Izolirani',
        // Orenji
        'ITKO' => 'Orenji',
        'IDCS' => 'Orenji',
        // Perth
        'IPPH' => 'Perth',
        'ILKL' => 'Perth',
        // Saint Barthelemy (Skopelos is no longer a separate airspace; it was
        // merged into Barthelemy, so both codes share one local channel).
        'IBTH' => 'Saint Barthelemy',
        'ISKP' => 'Saint Barthelemy',
        // Grindavik / Sauthemptona
        'IGRV' => 'Grindavik',
        'ISAU' => 'Sauthemptona',
    ];
}

/** Centre codes whose prefix does not name a field in this build. */
function atasoft_auth_centre_fields(): array
{
    return [
        'IOCC' => 'ITKO', // the reported "IOCC means ITKO_CTR"
        'IBCC' => 'IBTH', // Barthelemy, explicitly not IBLT
    ];
}

function atasoft_auth_field_for_code(string $code): string
{
    $code = strtoupper(trim($code));
    if ($code === '') {
        return '';
    }
    $known = array_keys(atasoft_auth_airport_groups());
    if (in_array($code, $known, true)) {
        return $code;
    }
    $explicit = atasoft_auth_centre_fields();
    if (isset($explicit[$code])) {
        return $explicit[$code];
    }
    if (!preg_match('/^I[A-Z]CC$/', $code)) {
        return '';
    }
    $candidates = [];
    foreach ($known as $field) {
        if (substr($field, 0, 2) . 'CC' === $code) {
            $candidates[] = $field;
        }
    }
    sort($candidates, SORT_STRING);
    return $candidates[0] ?? '';
}

function atasoft_auth_airport_group(string $code): string
{
    $field = atasoft_auth_field_for_code($code);
    if ($field === '') {
        return '';
    }
    $groups = atasoft_auth_airport_groups();
    return (string) ($groups[$field] ?? '');
}
