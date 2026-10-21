pub fn label() -> String {
    "item-12".to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn parses_constant() {
        assert_eq!("12".parse::<u32>().unwrap(), 12);
    }
}
