from runtime.security_scanner import scan_text


def test_env_assignment_to_identifier_is_not_a_hardcoded_secret() -> None:
    assert scan_text("process.env.COMMUNICATIONS_LOOKUP_SECRET=lookupSecret;") == ()


def test_env_assignment_to_quoted_literal_is_flagged() -> None:
    assert scan_text('COMMUNICATIONS_LOOKUP_SECRET="abc123XYZ456secret"') != ()


def test_clearly_marked_test_value_is_not_flagged() -> None:
    assert scan_text('COMMUNICATIONS_LOOKUP_SECRET="test-only-value-123456"') == ()
