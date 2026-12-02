package com.istudy.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;

/** Lets the H2 web console load in a browser. Local profile only; never active with postgres/production. */
@Configuration
@Profile("local")
@ConditionalOnProperty(name = "spring.h2.console.enabled", havingValue = "true")
public class LocalH2ConsoleSecurity {

  @Bean
  @Order(Ordered.HIGHEST_PRECEDENCE)
  SecurityFilterChain h2ConsoleSecurityChain(HttpSecurity http) throws Exception {
    return http
      .securityMatcher(new AntPathRequestMatcher("/h2-console/**"))
      .authorizeHttpRequests(a -> a.anyRequest().permitAll())
      .csrf(c -> c.disable())
      .headers(h -> h.frameOptions(f -> f.sameOrigin()))
      .build();
  }
}
